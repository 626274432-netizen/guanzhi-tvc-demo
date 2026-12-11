import { movePoints, toUnits, toPoints } from "../points";
import { invitationSummary } from "../quotas";
import { randomUUID, randomBytes } from "node:crypto";
import { z } from "zod";
import { pool, transaction } from "../db";
import { User, hash } from "../auth";
import { fail } from "../errors";

export function requireAdmin(user: User) {
  if (user.role !== "admin") fail(403, "ADMIN_REQUIRED", "仅管理员可访问。");
}
const reason = z.string().trim().min(3).max(300);
const schemas = {
  create: z
    .object({
      name: z.string().trim().min(1).max(50),
      initialCredits: z.number().min(0).max(1000000),
      realGenerationEnabled: z.boolean().default(false),
      reason,
    })
    .strict(),
  invitationSettings: z
    .object({
      maxAccounts: z.number().int().min(0).max(1000000).nullable(),
      reason,
    })
    .strict(),
  generationAccess: z
    .object({
      realGenerationEnabled: z.boolean(),
      reason,
    })
    .strict(),
  status: z
    .object({ status: z.enum(["active", "suspended"]), reason })
    .strict(),
  reset: z.object({ reason }).strict(),
  credits: z
    .object({
      delta: z
        .number()
        .min(-1000000)
        .max(1000000)
        .refine((n) => n !== 0),
      reason,
    })
    .strict(),
};
export async function mutateAdmin(
  actor: User,
  action: keyof typeof schemas,
  targetId: string | null,
  input: unknown,
  key: string | null,
) {
  requireAdmin(actor);
  if (!key || !/^[\w-]{16,100}$/.test(key))
    fail(400, "IDEMPOTENCY_REQUIRED", "操作缺少有效标识。");
  if (targetId && !z.uuid().safeParse(targetId).success)
    fail(404, "NOT_FOUND", "用户不存在。");
  const parsed = schemas[action].safeParse(input);
  if (!parsed.success)
    fail(400, "INVALID_INPUT", "请检查输入范围，并填写 3–300 字的操作原因。");
  const data = parsed.data as any;
  const fingerprint = hash(JSON.stringify({ action, targetId, data }));
  return transaction(async (db) => {
    // 管理写操作串行化，避免多个管理员交叉锁定账号；任务结算仍独立进行。
    await db.query("SELECT pg_advisory_xact_lock(7142302)");
    const {
      rows: [fresh],
    } = await db.query("SELECT role,status FROM users WHERE id=$1 FOR UPDATE", [
      actor.id,
    ]);
    if (fresh?.role !== "admin" || fresh.status !== "active")
      fail(403, "ADMIN_REQUIRED", "管理员权限已失效。");
    const {
      rows: [prior],
    } = await db.query(
      "SELECT * FROM admin_audit WHERE actor_id=$1 AND request_key=$2",
      [actor.id, key],
    );
    if (prior) {
      if (prior.fingerprint !== fingerprint)
        fail(409, "IDEMPOTENCY_CONFLICT", "相同操作标识不能用于不同内容。");
      return {
        ok: true,
        reused: true,
        userId: prior.target_id,
        code: null,
        message:
          "该操作已完成，未重复执行。访问码仅首次显示；若未保存，请重置访问码。",
      };
    }
    let target: any;
    if (targetId) {
      const { rows } = await db.query(
        "SELECT * FROM users WHERE id=$1 FOR UPDATE",
        [targetId],
      );
      target = rows[0];
      if (!target) fail(404, "NOT_FOUND", "用户不存在。");
      if (target.role === "admin" && ["status", "reset"].includes(action))
        fail(
          409,
          "PROTECTED_ADMIN",
          "当前阶段保护管理员账号；此操作仅支持普通用户。",
        );
    }
    let code: string | null = null,
      details: any = { reason: data.reason, billingUnit: "points" };
    if (action === "create") {
      const {
        rows: [capacity],
      } = await db.query(
        "SELECT max_accounts,(SELECT count(*)::int FROM users WHERE role='user') AS total FROM invitation_settings WHERE id=1",
      );
      if (
        capacity.max_accounts !== null &&
        capacity.total >= capacity.max_accounts
      )
        fail(
          409,
          "INVITATION_LIMIT",
          "邀请账号数量已达上限，请先调整账号容量。",
        );
      targetId = randomUUID();
      code = randomBytes(24).toString("base64url");
      await db.query(
        "INSERT INTO users(id,name,role,invite_hash,available,real_generation_enabled) VALUES($1,$2,'user',$3,0,$4)",
        [targetId, data.name, hash(code), data.realGenerationEnabled],
      );
      const units = toUnits(data.initialCredits);
      await movePoints(db, {
        ownerId: targetId!,
        actorId: actor.id,
        event: "grant",
        units,
        availableDelta: units,
        reservedDelta: 0,
        reason: data.reason,
        details: { source: "admin-allocation", paid: false },
      });
      details = {
        ...details,
        name: data.name,
        initialCredits: data.initialCredits,
        realGenerationEnabled: data.realGenerationEnabled,
      };
    } else if (action === "invitationSettings") {
      const {
        rows: [n],
      } = await db.query(
        "SELECT count(*)::int AS total FROM users WHERE role='user'",
      );
      if (data.maxAccounts !== null && data.maxAccounts < n.total)
        fail(
          409,
          "INVITATION_LIMIT",
          "账号上限不能少于已开通账号数，停用账号仍计入已开通数量。",
        );
      await db.query(
        "UPDATE invitation_settings SET max_accounts=$1,updated_at=now() WHERE id=1",
        [data.maxAccounts],
      );
      details = { ...details, maxAccounts: data.maxAccounts };
    } else if (action === "generationAccess") {
      await db.query(
        "UPDATE users SET real_generation_enabled=$1 WHERE id=$2",
        [data.realGenerationEnabled, targetId],
      );
      details = {
        ...details,
        realGenerationEnabled: data.realGenerationEnabled,
      };
    } else if (action === "status") {
      await db.query("UPDATE users SET status=$1 WHERE id=$2", [
        data.status,
        targetId,
      ]);
      if (data.status === "suspended")
        await db.query("DELETE FROM sessions WHERE user_id=$1", [targetId]);
      details = { ...details, from: target.status, to: data.status };
    } else if (action === "reset") {
      code = randomBytes(24).toString("base64url");
      await db.query("UPDATE users SET invite_hash=$1 WHERE id=$2", [
        hash(code),
        targetId,
      ]);
      await db.query("DELETE FROM sessions WHERE user_id=$1", [targetId]);
    } else if (action === "credits") {
      const units = toUnits(data.delta);
      await movePoints(db, {
        ownerId: targetId!,
        actorId: actor.id,
        event: "adjustment",
        units,
        availableDelta: units,
        reservedDelta: 0,
        reason: data.reason,
        details: { source: "admin-allocation", paid: false },
      });
      details = {
        ...details,
        delta: data.delta,
        before: toPoints(target.points_available),
        after: toPoints(Number(target.points_available) + units),
      };
    }
    await db.query(
      "INSERT INTO admin_audit(id,actor_id,target_id,action,details,request_key,fingerprint) VALUES($1,$2,$3,$4,$5,$6,$7)",
      [randomUUID(), actor.id, targetId, action, details, key, fingerprint],
    );
    return { ok: true, userId: targetId, code, reused: false };
  });
}
export function pageParams(url: URL) {
  const raw = url.searchParams.get("page") || "1";
  if (!/^\d{1,6}$/.test(raw) || Number(raw) < 1)
    fail(400, "INVALID_PAGE", "页码无效。");
  return { page: Number(raw), limit: 20, offset: (Number(raw) - 1) * 20 };
}
export async function listUsers(actor: User, url: URL) {
  requireAdmin(actor);
  const { page, limit, offset } = pageParams(url);
  const search = (url.searchParams.get("search") || "").trim().slice(0, 80);
  // 搜索作为普通文本处理，避免百分号和下划线误匹配。
  const params = [search];
  const where = "strpos(lower(u.name),lower($1))>0 OR strpos(lower(COALESCE(u.email,'')),lower($1))>0 OR u.id::text=$1";
  const {
    rows: [total],
  } = await pool().query(
    `SELECT count(*)::int AS total FROM users u WHERE ${where}`,
    params,
  );
  const { rows } = await pool().query(
    `SELECT u.id,u.name,u.email,u.role,u.status,u.points_available,u.points_reserved,u.created_at,u.real_generation_enabled,
    (SELECT count(*)::int FROM generation_tasks WHERE owner_id=u.id AND state='succeeded') AS videos_used,
    (SELECT count(*)::int FROM generation_tasks WHERE owner_id=u.id AND state IN ('accepted','submitting','submission_unknown','queued','running','saving','save_failed')) AS videos_reserved,
    COALESCE((SELECT sum(units) FROM point_ledger WHERE owner_id=u.id AND event_type='settle'),0) AS consumed,
    (SELECT count(*)::int FROM generation_tasks WHERE owner_id=u.id) AS task_count
    FROM users u WHERE ${where} ORDER BY u.created_at DESC,u.id LIMIT $2 OFFSET $3`,
    [...params, limit, offset],
  );
  return {
    users: rows.map(({ points_available, points_reserved, ...u }) => ({
      ...u,
      available: toPoints(points_available),
      reserved: toPoints(points_reserved),
      consumed: toPoints(u.consumed),
    })),
    total: total.total,
    page,
    limit,
    invitations: await invitationSummary(),
  };
}
export async function auditLog(actor: User, url: URL) {
  requireAdmin(actor);
  const { page, limit, offset } = pageParams(url);
  const {
    rows: [total],
  } = await pool().query("SELECT count(*)::int AS total FROM admin_audit");
  const { rows } = await pool().query(
    "SELECT a.id,a.action,a.details,a.created_at,u.name AS actor_name,t.name AS target_name FROM admin_audit a JOIN users u ON u.id=a.actor_id LEFT JOIN users t ON t.id=a.target_id ORDER BY a.created_at DESC,a.id LIMIT $1 OFFSET $2",
    [limit, offset],
  );
  return { entries: rows, total: total.total, page, limit };
}
