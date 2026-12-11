import { reserveEntitlement, finishEntitlement } from "../memberships";
import path from "node:path";
import sharp from "sharp";
import { randomUUID, createHash } from "node:crypto";
import { pool, transaction } from "../db";
import { type User } from "../auth";
import { requireAdmin } from "../admin";
import { fail } from "../errors";
import { storageRoot } from "../config";
import { getAsset, readPrivateFile } from "../storage";
import { movePoints, toPoints } from "../points";
import {
  posterSchema,
  posterSizes,
  POSTER_POLICY,
  IMAGE_MODEL,
  type PosterInput,
} from "./schema";
export { posterSchema };
export const POSTER_CAPABILITIES = {
  policyVersion: POSTER_POLICY,
  maxReferences: 4,
  maxUploadMB: 10,
  maxPrompt: 32000,
  outputCount: 1,
  editingEnabled: true,
  sizes: posterSizes,
  sizeConstraints: {
    multiple: 16,
    maxEdge: 3840,
    minPixels: 655360,
    maxPixels: 8294400,
    maxAspect: 3,
  },
  verifiedSizes: ["1024x1024", "864x1536"],
  imageProvider: "云创算力",
  models: [
    {
      id: IMAGE_MODEL,
      name: "标准图片",
      enabled: true,
      description: "海报生成与图片修改 · 云创算力",
    },
    {
      id: "midjourney",
      name: "创意图片",
      enabled: false,
      description: "即将开放",
    },
  ],
  qualities: [
    { value: "auto", label: "自动（默认）" },
    { value: "low", label: "草稿" },
    { value: "medium", label: "标准" },
    { value: "high", label: "精细" },
  ],
};
export function parsePoster(raw: unknown): PosterInput {
  const p = posterSchema.safeParse(raw);
  if (!p.success)
    fail(400, "INVALID_POSTER", "请检查画面描述、图片、尺寸和权属确认。");
  return p.data;
}
export async function posterImage(user: User, id: string, admin = false) {
  if (!/^[a-f\d-]{36}$/i.test(id)) fail(404, "NOT_FOUND", "图片不存在。");
  if (admin) requireAdmin(user);
  const {
    rows: [row],
  } = await pool().query(
    `SELECT i.*,t.state,t.deleted_at FROM poster_images i JOIN poster_tasks t ON t.id=i.task_id WHERE i.id=$1 ${admin ? "" : "AND i.owner_id=$2"}`,
    admin ? [id] : [id, user.id],
  );
  if (!row) fail(404, "NOT_FOUND", "图片不存在。");
  return row;
}
export async function resolvePoster(
  user: User,
  input: PosterInput,
  bytes = false,
) {
  const items: { width: number; height: number; key: string }[] = [];
  if (input.sourceImageId) {
    const s = await posterImage(user, input.sourceImageId);
    if (s.deleted_at) fail(409, "SOURCE_DELETED", "请先从回收站恢复原图。");
    items.push({ width: s.width, height: s.height, key: s.original_key });
  }
  for (const id of input.assetIds) {
    const a = await getAsset(user, id);
    if (a.media_kind !== "image")
      fail(400, "INVALID_ASSET", "请上传图片素材。");
    items.push({ width: a.width, height: a.height, key: a.storage_key });
  }
  if (items.length > 4)
    fail(400, "REFERENCE_LIMIT", "本工作台每次最多使用4张图片（包括原图）。");
  let mask: Buffer | undefined;
  if (input.maskId) {
    if (!items.length) fail(400, "MASK_SOURCE", "局部修改需要原图。");
    const a = await getAsset(user, input.maskId);
    if (
      a.media_kind !== "image" ||
      a.width !== items[0].width ||
      a.height !== items[0].height
    )
      fail(400, "INVALID_MASK", "涂选区域与原图尺寸不匹配，请重新涂选。");
    mask = await readPrivateFile(a.storage_key);
    const meta = await sharp(mask).metadata();
    const stats = await sharp(mask).stats();
    const alpha = stats.channels[3];
    if (
      meta.format !== "png" ||
      !meta.hasAlpha ||
      !alpha ||
      alpha.min !== 0 ||
      alpha.max !== 255
    )
      fail(400, "EMPTY_MASK", "请涂选需要修改的区域，并保留部分原画面。");
  }
  return {
    items,
    images: bytes
      ? await Promise.all(
          items.map(async (i) =>
            sharp(await readPrivateFile(i.key))
              .rotate()
              .png()
              .toBuffer(),
          ),
        )
      : [],
    mask,
  };
}
export async function posterEstimate(user: User, raw: unknown) {
  const input = parsePoster(raw);
  await resolvePoster(user, input);
  return {
    points: 0,
    units: 0,
    basis: "platform-paid",
  };
}
export async function createPoster(
  user: User,
  raw: unknown,
  key: string | null,
) {
  const input = parsePoster(raw);
  if (!key || !/^[\w-]{16,100}$/.test(key))
    fail(400, "INVALID_KEY", "请刷新页面后重试。");
  const hash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  const existing = await pool().query(
    "SELECT id,request_hash FROM poster_tasks WHERE owner_id=$1 AND idempotency_key=$2",
    [user.id, key],
  );
  if (existing.rows[0]) {
    if (existing.rows[0].request_hash !== hash)
      fail(409, "IDEMPOTENCY_CONFLICT", "该提交已使用不同参数，请刷新。");
    return { id: existing.rows[0].id };
  }
  await resolvePoster(user, input);
  const price = { provider: "128api", billingMode: "counts" };
  const units = 0;
  return transaction(async (db) => {
    const {
      rows: [u],
    } = await db.query("SELECT * FROM users WHERE id=$1 FOR UPDATE", [user.id]);
    if (u?.status !== "active" || !u.real_generation_enabled)
      fail(403, "GENERATION_DISABLED", "请联系管理员开通真实生成权限。");
    const {
      rows: [prior],
    } = await db.query(
      "SELECT id,request_hash FROM poster_tasks WHERE owner_id=$1 AND idempotency_key=$2",
      [user.id, key],
    );
    if (prior) {
      if (prior.request_hash !== hash)
        fail(409, "IDEMPOTENCY_CONFLICT", "请求参数已变化。");
      return { id: prior.id };
    }
    const {
      rows: [n],
    } = await db.query(
      "SELECT count(*)::int n FROM poster_tasks WHERE owner_id=$1 AND state IN ('accepted','generating','saving','submission_unknown','save_failed','billing_pending')",
      [user.id],
    );
    if (n.n >= 2)
      fail(
        429,
        "POSTER_LIMIT",
        "已有两项海报任务未完成，请完成或核对后再提交。",
      );
    const id = randomUUID();
    await db.query(
      "INSERT INTO poster_tasks(id,owner_id,model,idempotency_key,request_hash,request,state,price_snapshot,reserved_units,policy_version) VALUES($1,$2,$3,$4,$5,$6,'accepted',$7,$8,$9)",
      [id, user.id, IMAGE_MODEL, key, hash, input, price, units, POSTER_POLICY],
    );
    await reserveEntitlement(db, user.id, id, "image");
    await db.query(
      "INSERT INTO poster_events(task_id,state,details) VALUES($1,'accepted',$2)",
      [
        id,
        {
          policyVersion: POSTER_POLICY,
          rightsConfirmed: true,
          visibleMark: true,
        },
      ],
    );
    return { id };
  });
}
export async function listPosters(user: User, url: URL, admin = false) {
  if (admin) requireAdmin(user);
  const page = Math.max(
      1,
      Math.min(10000, Number(url.searchParams.get("page")) || 1),
    ),
    trash = url.searchParams.get("scope") === "trash";
  const where = admin
      ? "TRUE"
      : `t.owner_id=$1 AND t.deleted_at IS ${trash ? "NOT " : ""}NULL`,
    params = admin ? [] : [user.id];
  const { rows } = await pool().query(
    `SELECT t.id,t.model,t.state,t.request,t.reserved_units,t.settled_units,t.price_snapshot->>'billingMode' AS billing_mode,t.message,t.created_at,t.updated_at,t.starred,t.deleted_at,t.upstream_request_id,u.name AS user_name,(SELECT COALESCE(jsonb_agg(jsonb_build_object('id',i.id,'width',i.width,'height',i.height) ORDER BY i.position),'[]') FROM poster_images i WHERE i.task_id=t.id) AS images FROM poster_tasks t JOIN users u ON u.id=t.owner_id WHERE ${where} ORDER BY t.created_at DESC LIMIT 30 OFFSET $${params.length + 1}`,
    [...params, (page - 1) * 30],
  );
  const {
    rows: [count],
  } = await pool().query(
    `SELECT count(*)::int n FROM poster_tasks t WHERE ${where}`,
    params,
  );
  return {
    tasks: rows.map((t) => ({
      ...t,
      billingMode: t.billing_mode,
      estimatedPoints: toPoints(t.reserved_units),
      settledPoints:
        t.settled_units === null ? null : toPoints(t.settled_units),
      images: t.images.map((i: any) => ({
        ...i,
        url: `/api/v1/${admin ? "junbujian/" : ""}posters/images/${i.id}`,
      })),
    })),
    total: count.n,
    page,
  };
}
export async function mutatePoster(
  user: User,
  id: string,
  action: string,
  starred?: boolean,
) {
  if (!/^[a-f\d-]{36}$/i.test(id)) fail(404, "NOT_FOUND", "任务不存在。");
  return transaction(async (db) => {
    const {
      rows: [t],
    } = await db.query(
      "SELECT * FROM poster_tasks WHERE id=$1 AND owner_id=$2 FOR UPDATE",
      [id, user.id],
    );
    if (!t) fail(404, "NOT_FOUND", "任务不存在。");
    if (action === "retry-save") {
      if (!["save_failed", "billing_pending"].includes(t.state))
        fail(409, "STATE", "当前任务不能重试保存。");
      await db.query(
        "UPDATE poster_tasks SET state='saving',message=NULL,updated_at=now() WHERE id=$1",
        [id],
      );
    } else if (action === "star" && typeof starred === "boolean")
      await db.query("UPDATE poster_tasks SET starred=$2 WHERE id=$1", [
        id,
        starred,
      ]);
    else if (action === "trash" || action === "restore") {
      if (!["succeeded", "failed"].includes(t.state))
        fail(409, "STATE", "任务尚未完成或费用待核对，暂不能移入回收站。");
      await db.query(
        `UPDATE poster_tasks SET deleted_at=${action === "trash" ? "now()" : "NULL"} WHERE id=$1`,
        [id],
      );
    } else fail(400, "ACTION", "无效操作。");
    await db.query("INSERT INTO poster_events(task_id,state) VALUES($1,$2)", [
      id,
      action,
    ]);
    return { ok: true };
  });
}
export async function posterReceiptFile(id: string) {
  return path.join(storageRoot, "posters", id, "receipt.json");
}
// 管理员只可退还未知任务的本地预留；不触发重新生成，也不声称上游退款。
export async function releaseUnknownPoster(
  user: User,
  id: string,
  reason: string,
) {
  requireAdmin(user);
  if (
    !/^[a-f\d-]{36}$/i.test(id) ||
    reason.trim().length < 5 ||
    reason.length > 500
  )
    fail(400, "REASON", "请填写核对依据（5–500字）。");
  return transaction(async (db) => {
    const {
      rows: [t],
    } = await db.query("SELECT * FROM poster_tasks WHERE id=$1 FOR UPDATE", [
      id,
    ]);
    if (!t || !["submission_unknown", "billing_pending"].includes(t.state))
      fail(409, "STATE", "只可核对待确认的任务。");
    if (t.price_snapshot?.billingMode === "counts")
      await finishEntitlement(
        db,
        t.owner_id,
        t.id,
        t.state === "billing_pending",
      );
    if (Number(t.reserved_units) > 0)
      await movePoints(db, {
        ownerId: t.owner_id,
        actorId: user.id,
        posterTaskId: id,
        event: "release",
        units: Number(t.reserved_units),
        availableDelta: Number(t.reserved_units),
        reservedDelta: -Number(t.reserved_units),
        reason: "管理员核对后退回海报预留",
        details: { reason, actorId: user.id },
      });
    await db.query(
      "UPDATE poster_tasks SET state=$2,settled_units=0,message=$3,updated_at=now() WHERE id=$1",
      [
        id,
        t.state === "billing_pending" ? "succeeded" : "failed",
        Number(t.reserved_units) > 0
          ? "管理员已核对并释放旧版任务的预留"
          : "管理员已核对并关闭异常任务",
      ],
    );
    await db.query(
      "INSERT INTO poster_events(task_id,state,details) VALUES($1,'admin_release',$2)",
      [id, { actorId: user.id, reason }],
    );
    await db.query(
      "INSERT INTO admin_audit(id,actor_id,target_id,action,details,request_key,fingerprint) VALUES($1,$2,$3,'poster_release',$4,$5,$6)",
      [
        randomUUID(),
        user.id,
        t.owner_id,
        { posterTaskId: id, reason },
        "poster-release-" + id,
        createHash("sha256")
          .update(id + reason)
          .digest("hex"),
      ],
    );
    return { ok: true };
  });
}
