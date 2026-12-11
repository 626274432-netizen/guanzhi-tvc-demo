import { reserveEntitlement } from "../memberships";
import {
  validateWatermarkConsent,
  logWatermark,
  shouldRemoveVisible,
} from "../watermark";
import { estimatePoints, movePoints, releasePoints, toPoints } from "../points";
import { videoProvider } from "../config";

import { randomUUID } from "node:crypto";
import { pool, transaction } from "../db";
import { hash, User } from "../auth";
import { fail } from "../errors";
import { inputSchema, GenerationInput } from "./schema";
export function parseInput(body: unknown) {
  const p = inputSchema.safeParse(body);
  if (!p.success)
    fail(
      400,
      "INVALID_INPUT",
      "请检查提示词、素材、生成参数，并确认素材权属与内容规范。",
    );
  return p.data;
}
export function fingerprint(v: GenerationInput) {
  return hash(
    JSON.stringify({
      ...v,
      assets:
        v.mode === "reference"
          ? v.assets
          : [...v.assets].sort((a, b) => a.role.localeCompare(b.role)), // 参考模式保留输入编号顺序。
    }),
  );
}
async function validateAssets(user: User, input: GenerationInput, db = pool()) {
  for (const a of input.assets) {
    const { rows } = await db.query(
      "SELECT id FROM assets WHERE id=$1 AND owner_id=$2",
      [a.assetId, user.id],
    );
    if (!rows.length)
      fail(400, "INVALID_ASSET", "素材不存在或你无权使用，请重新上传。");
  }
}
export async function quote(user: User, input: GenerationInput) {
  if (videoProvider() !== "mock") {
    const {
      rows: [owner],
    } = await pool().query(
      "SELECT is_owner,real_generation_enabled FROM users WHERE id=$1 AND status='active'",
      [user.id],
    );
    if (!owner?.is_owner && !owner?.real_generation_enabled)
      fail(403, "GENERATION_DISABLED", "管理员尚未为此账号开通真实生成权限。");
  }
  await validateAssets(user, input);
  const {
    rows: [watermarkAccount],
  } = await pool().query("SELECT * FROM users WHERE id=$1", [user.id]);
  const watermark =
    videoProvider() === "mock"
      ? { removeVisible: false }
      : await validateWatermarkConsent(pool(), watermarkAccount);
  const id = randomUUID();
  const snapshot = await estimatePoints(user.id, input, pool(), true);
  const units = snapshot.totalUnits;
  await pool().query(
    "INSERT INTO quotes(id,owner_id,request_hash,units,expires_at,pricing_version,provider,billing_snapshot) VALUES($1,$2,$3,$4,now()+interval '10 minutes',1,$5,$6)",
    [id, user.id, fingerprint(input), units, videoProvider(), snapshot],
  );
  await pool().query("UPDATE quotes SET watermark_snapshot=$1 WHERE id=$2", [
    watermark,
    id,
  ]);
  return {
    watermarkRemoved: shouldRemoveVisible(watermark),
    id,
    units: snapshot.billingMode === "counts" ? 1 : toPoints(units),
    snapshot,
    pricingVersion: snapshot.version,
    isMock: videoProvider() === "mock",
    estimatedCostFen: null,
    expiresIn: 600,
  };
}
export async function createGeneration(
  user: User,
  input: GenerationInput,
  quoteId: unknown,
  idempotencyKey: string | null,
) {
  if (!idempotencyKey || !/^[\w-]{16,100}$/.test(idempotencyKey))
    fail(400, "IDEMPOTENCY_REQUIRED", "提交缺少有效幂等标识。");
  if (typeof quoteId !== "string" || !/^[a-f\d-]{36}$/i.test(quoteId))
    fail(400, "QUOTE_REQUIRED", "请重新获取估算。");
  const requestHash = fingerprint(input);
  return transaction(async (db) => {
    const {
      rows: [account],
    } = await db.query("SELECT * FROM users WHERE id=$1 FOR UPDATE", [user.id]);
    if (!account || account.status !== "active")
      fail(401, "ACCOUNT_DISABLED", "账号已停用，请联系管理员。");
    const {
      rows: [existing],
    } = await db.query(
      "SELECT id,batch_id,request_hash FROM generation_tasks WHERE owner_id=$1 AND idempotency_key=$2",
      [user.id, idempotencyKey],
    );
    if (existing) {
      if (existing.request_hash !== requestHash)
        fail(409, "IDEMPOTENCY_CONFLICT", "相同提交标识不能用于不同参数。");
      return {
        batchId: existing.batch_id,
        tasks: [{ id: existing.id }],
        reused: true,
      };
    }
    const {
      rows: [q],
    } = await db.query(
      "SELECT * FROM quotes WHERE id=$1 AND owner_id=$2 AND expires_at>now()",
      [quoteId, user.id],
    );
    if (!q || q.request_hash !== requestHash)
      fail(409, "QUOTE_EXPIRED", "估算已过期或参数已改变，请重新提交。");
    if (q.provider !== videoProvider())
      fail(409, "QUOTE_EXPIRED", "生成模式已变更，请重新获取报价。");
    if (
      q.provider !== "mock" &&
      !account.is_owner &&
      !account.real_generation_enabled
    )
      fail(403, "GENERATION_DISABLED", "管理员尚未为此账号开通真实生成权限。");
    if (!q.billing_snapshot)
      fail(409, "QUOTE_EXPIRED", "计量规则已更新，请刷新后重新提交。");
    const watermark =
      q.provider === "mock"
        ? {
            removeVisible: false,
            consentId: undefined,
            policyVersion: undefined,
          }
        : await validateWatermarkConsent(db, account);
    if (
      JSON.stringify(q.watermark_snapshot || { removeVisible: false }) !==
      JSON.stringify(watermark)
    ) {
      // jsonb key order is not stable; compare semantic values below.
      const prior = q.watermark_snapshot || { removeVisible: false };
      if (
        prior.removeVisible !== watermark.removeVisible ||
        prior.consentId !== watermark.consentId ||
        prior.policyVersion !== watermark.policyVersion
      )
        fail(409, "QUOTE_EXPIRED", "水印设置已变化，请刷新报价后提交。");
    }
    const checked = await estimatePoints(user.id, input, db, true);
    if (
      checked.totalUnits !== q.billing_snapshot.totalUnits ||
      checked.billingMode !== q.billing_snapshot.billingMode
    )
      fail(409, "QUOTE_EXPIRED", "素材或计费规则已变化，请重新报价。");
    if (
      q.billing_snapshot.billingMode !== "counts" &&
      Number(account.points_available) < q.units
    )
      fail(402, "POINTS_INSUFFICIENT", "可用积分不足，请联系管理员分配积分。");
    const {
      rows: [counts],
    } = await db.query(
      "SELECT count(*)::int AS count FROM generation_tasks WHERE owner_id=$1 AND state IN ('accepted','submitting','submission_unknown','queued','running','saving','save_failed')",
      [user.id],
    );
    if (counts.count >= 5)
      fail(429, "TASK_LIMIT", "最多同时保留 5 个进行中的任务，请等待后再试。");
    // 在事务中再次校验素材归属，避免绕过报价阶段。
    for (const a of input.assets) {
      const { rows } = await db.query(
        "SELECT id FROM assets WHERE id=$1 AND owner_id=$2",
        [a.assetId, user.id],
      );
      if (!rows.length) fail(400, "INVALID_ASSET", "素材不存在或不可访问。");
    }
    const id = randomUUID(),
      batch = randomUUID();
    await db.query(
      "INSERT INTO generation_tasks(id,owner_id,batch_id,provider,idempotency_key,request_hash,request,state,units,policy_version,rights_confirmed_at,pricing_version,estimated_cost_fen,cost_basis,billing_snapshot) VALUES($1,$2,$3,$10,$4,$5,$6,'accepted',$7,$8,now(),$9,$11,$12,$13)",
      [
        id,
        user.id,
        batch,
        idempotencyKey,
        requestHash,
        JSON.stringify(input),
        q.units,
        input.policyVersion,
        q.pricing_version,
        q.provider,
        q.billing_snapshot.billingMode === "counts"
          ? null
          : Math.round(q.units / 10000),
        q.billing_snapshot.billingMode === "counts"
          ? "成功生成1条扣1次"
          : q.provider === "minimax-official"
            ? "MiniMax 官方刊例价 2026-09-05，实际账单待核对"
            : q.provider === "guanzhi-meta"
              ? "云创算力 MiniMax-Meta 报价，按中转账单结算"
              : null,
        q.billing_snapshot,
      ],
    );
    await db.query(
      "UPDATE generation_tasks SET watermark_snapshot=$1 WHERE id=$2",
      [watermark, id],
    );
    if (shouldRemoveVisible(watermark))
      await logWatermark(db, account, "task_requested", watermark, id);
    for (const a of input.assets)
      await db.query("INSERT INTO task_assets VALUES($1,$2,$3)", [
        id,
        a.assetId,
        a.role,
      ]);
    if (q.billing_snapshot.billingMode === "counts")
      await reserveEntitlement(db, user.id, id, "video");
    else
      await movePoints(db, {
        ownerId: user.id,
        taskId: id,
        event: "reserve",
        units: q.units,
        availableDelta: -q.units,
        reservedDelta: q.units,
        reason: "提交任务预留积分",
        details: q.billing_snapshot,
      });
    await db.query(
      "INSERT INTO task_events(task_id,state) VALUES($1,'accepted')",
      [id],
    );
    await db.query("INSERT INTO outbox_events(id,task_id) VALUES($1,$2)", [
      randomUUID(),
      id,
    ]);
    return {
      batchId: batch,
      tasks: [{ id, state: "accepted" }],
      reused: false,
    };
  });
}
export function toView(t: any) {
  return {
    id: t.id,
    watermarkRemoved: shouldRemoveVisible(t.watermark_snapshot),
    batchId: t.batch_id,
    ...t.request,
    assets: (t.request.assets || []).map((ref: any) => ({
      ...ref,
      name:
        t.assets?.find((a: any) => a.assetId === ref.assetId)?.name || "素材",
    })),
    state: t.state,
    isDemo: process.env.TVC_DEMO === "1",
    isMock: t.provider === "mock",
    providerTaskId: t.provider_task_id,
    estimatedCostFen: t.estimated_cost_fen,
    officialUsage: t.official_usage,
    units:
      t.billing_snapshot?.billingMode === "counts"
        ? 1
        : t.billing_snapshot
          ? toPoints(t.units)
          : t.units,
    billingUnit:
      t.billing_snapshot?.billingMode === "counts"
        ? "counts"
        : t.billing_snapshot
          ? "points"
          : "legacy-test-credit",
    settledPoints:
      t.settled_point_units === null ? null : toPoints(t.settled_point_units),
    billingSnapshot: t.billing_snapshot,
    settlementDetail: t.settlement_detail,
    pricingVersion: t.billing_snapshot?.version ?? Number(t.pricing_version),
    createdAt: t.created_at,
    updatedAt: t.updated_at,
    deletedAt: t.deleted_at,
    starred: t.starred,
    message: t.message,
    output:
      t.output_key && !t.deleted_at
        ? { playbackUrl: "/api/v1/generations/" + t.id + "/download" }
        : undefined,
  };
}
export async function listTasks(user: User, trash = false) {
  const { rows } = await pool().query(
    `SELECT t.*,COALESCE((SELECT jsonb_agg(jsonb_build_object('assetId',a.id,'role',ta.role,'name',a.name)) FROM task_assets ta JOIN assets a ON a.id=ta.asset_id WHERE ta.task_id=t.id),'[]'::jsonb) AS assets FROM generation_tasks t WHERE t.owner_id=$1 AND t.deleted_at IS ${trash ? "NOT " : ""}NULL ORDER BY t.created_at DESC LIMIT 100`,
    [user.id],
  );
  return rows.map(toView);
}
export async function getTask(user: User, id: string) {
  if (!/^[a-f\d-]{36}$/i.test(id)) fail(404, "NOT_FOUND", "任务不存在。");
  const {
    rows: [t],
  } = await pool().query(
    "SELECT * FROM generation_tasks WHERE id=$1 AND owner_id=$2",
    [id, user.id],
  );
  if (!t) fail(404, "NOT_FOUND", "任务不存在或无访问权限。");
  return t;
}
export async function mutateTask(
  user: User,
  id: string,
  action: "trash" | "restore" | "star" | "cancel",
  starred = false,
) {
  await getTask(user, id);
  await transaction(async (db) => {
    const {
      rows: [t],
    } = await db.query(
      "SELECT * FROM generation_tasks WHERE id=$1 AND owner_id=$2 FOR UPDATE",
      [id, user.id],
    );
    if (action === "cancel") {
      if (t.state === "cancelled") return;
      if (t.provider !== "mock" && t.state !== "accepted")
        fail(
          409,
          "CANNOT_CANCEL",
          "已提交上游的任务不能本地取消，避免误退额度。",
        );
      if (!["accepted", "queued", "running"].includes(t.state))
        fail(409, "CANNOT_CANCEL", "当前阶段不能取消。");
      await db.query(
        "UPDATE generation_tasks SET state='cancelled',updated_at=now() WHERE id=$1",
        [id],
      );
      if (t.billing_snapshot) await releasePoints(db, t);
      else {
        const result = await db.query(
          "INSERT INTO usage_ledger(owner_id,task_id,event_type,units) VALUES($1,$2,'release',$3) ON CONFLICT DO NOTHING RETURNING id",
          [user.id, id, t.units],
        );
        if (result.rowCount)
          await db.query(
            "UPDATE users SET available=available+$1,reserved=reserved-$1 WHERE id=$2",
            [t.units, user.id],
          );
      }
      await db.query(
        "INSERT INTO task_events(task_id,state) VALUES($1,'cancelled')",
        [id],
      );
    } else if (action === "star")
      await db.query(
        "UPDATE generation_tasks SET starred=$1,updated_at=now() WHERE id=$2",
        [starred, id],
      );
    else
      await db.query(
        `UPDATE generation_tasks SET deleted_at=${action === "trash" ? "now()" : "NULL"},updated_at=now() WHERE id=$1`,
        [id],
      );
  });
  return { ok: true };
}

export async function retrySave(user: User, id: string) {
  await getTask(user, id);
  await transaction(async (db) => {
    const {
      rows: [t],
    } = await db.query(
      "SELECT * FROM generation_tasks WHERE id=$1 AND owner_id=$2 FOR UPDATE",
      [id, user.id],
    );
    if (
      !["minimax-official", "guanzhi-meta"].includes(t.provider) ||
      t.state !== "save_failed"
    )
      fail(409, "CANNOT_RETRY_SAVE", "当前任务不需要重试保存。");
    await db.query(
      "UPDATE generation_tasks SET state='saving',save_attempts=0,message='重新保存已生成视频，不会重新生成。',updated_at=now() WHERE id=$1",
      [id],
    );
    await db.query("INSERT INTO outbox_events(id,task_id) VALUES($1,$2)", [
      randomUUID(),
      id,
    ]);
  });
  return { ok: true };
}
