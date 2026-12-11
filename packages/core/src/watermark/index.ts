import { randomUUID } from "node:crypto";
import { z } from "zod";
import { pool, transaction } from "../db";
import type { User } from "../auth";
import { fail } from "../errors";
import {
  WATERMARK_POLICY_VERSION,
  WATERMARK_TERMS,
  shouldRemoveVisible,
} from "./policy";
export { shouldRemoveVisible } from "./policy";
export async function getWatermarkSettings(user: User) {
  const {
    rows: [a],
  } = await pool().query(
    "SELECT remove_visible_watermark,watermark_consent_id FROM users WHERE id=$1",
    [user.id],
  );
  return {
    removeVisible: a?.remove_visible_watermark === true,
    policyVersion: WATERMARK_POLICY_VERSION,
    terms: WATERMARK_TERMS,
  };
}
export async function logWatermark(
  db: Pick<ReturnType<typeof pool>, "query">,
  owner: { id: string; name: string },
  event: string,
  details: unknown,
  taskId: string | null = null,
) {
  const id = randomUUID();
  await db.query(
    "INSERT INTO watermark_events(id,owner_id,subject_name,event,task_id,policy_version,details) VALUES($1,$2,$3,$4,$5,$6,$7)",
    [
      id,
      owner.id,
      owner.name,
      event,
      taskId,
      WATERMARK_POLICY_VERSION,
      JSON.stringify(details),
    ],
  );
  return id;
}
export async function saveWatermarkSettings(user: User, body: unknown) {
  const parsed = z
    .object({
      removeVisible: z.boolean(),
      accepted: z.boolean(),
      policyVersion: z.literal(WATERMARK_POLICY_VERSION),
    })
    .strict()
    .safeParse(body);
  if (!parsed.success)
    fail(
      400,
      "INVALID_WATERMARK_SETTINGS",
      "设置格式或规则版本已变化，请刷新后重试。",
    );
  const v = parsed.data;
  if (v.removeVisible && !v.accepted)
    fail(
      400,
      "WATERMARK_CONSENT_REQUIRED",
      "请先阅读并主动确认 AI 水印管理规则。",
    );
  await transaction(async (db) => {
    const {
      rows: [a],
    } = await db.query("SELECT * FROM users WHERE id=$1 FOR UPDATE", [user.id]);
    if (!a || a.status !== "active") fail(401, "AUTH_REQUIRED", "账号已失效。");
    if (a.remove_visible_watermark === v.removeVisible) return;
    const id = await logWatermark(
      db,
      a,
      v.removeVisible ? "enabled" : "disabled",
      {
        accepted: v.accepted,
        removeVisible: v.removeVisible,
        terms: WATERMARK_TERMS,
      },
    );
    await db.query(
      "UPDATE users SET remove_visible_watermark=$1,watermark_consent_id=$2 WHERE id=$3",
      [v.removeVisible, v.removeVisible ? id : null, user.id],
    );
  });
  return getWatermarkSettings(user);
}
export function snapshotFor(account: any) {
  return account.remove_visible_watermark === true
    ? {
        removeVisible: true,
        consentId: account.watermark_consent_id,
        policyVersion: WATERMARK_POLICY_VERSION,
      }
    : { removeVisible: false };
}
export async function validateWatermarkConsent(
  db: Pick<ReturnType<typeof pool>, "query">,
  account: any,
) {
  const snapshot = snapshotFor(account);
  if (snapshot.removeVisible) {
    if (!shouldRemoveVisible(snapshot))
      fail(
        409,
        "WATERMARK_CONSENT_REQUIRED",
        "水印规则已更新，请重新保存设置。",
      );
    const r = await db.query(
      "SELECT id FROM watermark_events WHERE id=$1 AND owner_id=$2 AND event='enabled' AND policy_version=$3",
      [snapshot.consentId, account.id, WATERMARK_POLICY_VERSION],
    );
    if (!r.rowCount)
      fail(
        409,
        "WATERMARK_CONSENT_REQUIRED",
        "找不到有效的水印申请记录，请重新保存设置。",
      );
  }
  return snapshot;
}
export async function listWatermarkEvents(
  user: User,
  pageValue: string | null,
) {
  if (user.role !== "admin")
    fail(403, "ADMIN_REQUIRED", "仅管理员可以查看合规日志。");
  const page = Math.max(
    1,
    Math.min(100000, Number.parseInt(pageValue || "1") || 1),
  );
  const { rows } = await pool().query(
    "SELECT id,owner_id,subject_name,event,task_id,policy_version,created_at,retain_until FROM watermark_events ORDER BY created_at DESC,id DESC LIMIT 30 OFFSET $1",
    [(page - 1) * 30],
  );
  return { events: rows, page, hasMore: rows.length === 30 };
}
