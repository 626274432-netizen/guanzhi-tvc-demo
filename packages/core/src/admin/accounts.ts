import { z } from "zod";
import { randomUUID, createHmac } from "node:crypto";
import { pool, transaction } from "../db";
import { type User } from "../auth";
import { requireAdmin } from "./index";
import { usernameSchema, passwordSchema } from "../auth/user-password";
import { hashPassword } from "../auth/admin-password";
import { fail } from "../errors";
import { emailSecret } from "../auth/email-secret";
const base = {
  revision: z.number().int().nonnegative(),
  reason: z.string().trim().min(3).max(300),
};
const input = z.discriminatedUnion("action", [
  z
    .object({
      ...base,
      action: z.literal("profile"),
      username: usernameSchema,
      name: z.string().trim().min(1).max(50),
      note: z.string().trim().max(1000),
    })
    .strict(),
  z
    .object({
      ...base,
      action: z.literal("email"),
      email: z.string().trim().toLowerCase().email().max(254),
      identityConfirmed: z.literal(true),
    })
    .strict(),
  z
    .object({
      ...base,
      action: z.literal("password"),
      password: passwordSchema,
      passwordConfirm: z.string().max(128),
    })
    .strict(),
  z.object({ ...base, action: z.literal("logout") }).strict(),
]);
export async function mutateAccount(
  actor: User,
  id: string,
  raw: unknown,
  key: string | null,
) {
  requireAdmin(actor);
  if (!z.uuid().safeParse(id).success) fail(404, "NOT_FOUND", "用户不存在。");
  if (!key || !/^[\w-]{16,100}$/.test(key))
    fail(400, "IDEMPOTENCY", "缺少操作标识，请刷新。");
  const p = input.safeParse(raw);
  if (!p.success) fail(400, "INPUT", "请检查账号信息、密码规则和操作原因。");
  const a = p.data;
  if (a.action === "password" && a.password !== a.passwordConfirm)
    fail(400, "INPUT", "两次输入的密码不一致。");
  // Keyed digest prevents a stored fingerprint from becoming a password guessing oracle.
  const fingerprint = createHmac("sha256", emailSecret())
    .update(JSON.stringify({ id, a }))
    .digest("hex");
  try {
    return await transaction(async (db) => {
      // Same order as email verification: email lock before locking target users.
      await db.query("SELECT pg_advisory_xact_lock(7142315)");
      await db.query("SELECT pg_advisory_xact_lock(7142302)");
      const admin = (
        await db.query("SELECT role,status FROM users WHERE id=$1 FOR UPDATE", [
          actor.id,
        ])
      ).rows[0];
      if (admin?.role !== "admin" || admin.status !== "active")
        fail(403, "ADMIN_REQUIRED", "管理员权限已失效。");
      const prior = (
        await db.query(
          "SELECT fingerprint FROM admin_audit WHERE actor_id=$1 AND request_key=$2",
          [actor.id, key],
        )
      ).rows[0];
      if (prior) {
        if (prior.fingerprint !== fingerprint)
          fail(409, "IDEMPOTENCY_CONFLICT", "请勿用同一操作标识提交不同修改。");
        return { ok: true, reused: true };
      }
      const u = (
        await db.query("SELECT * FROM users WHERE id=$1 FOR UPDATE", [id])
      ).rows[0];
      if (!u) fail(404, "NOT_FOUND", "用户不存在。");
      if (u.role !== "user" || u.is_owner)
        fail(
          409,
          "PROTECTED_ADMIN",
          "此处只管理普通用户，不能修改管理员账号。",
        );
      if (u.account_revision !== a.revision)
        fail(409, "STALE_ACCOUNT", "该账号已被修改，请刷新用户资料后再操作。");
      const details: any = { reason: a.reason };
      let revoke = false;
      if (a.action === "profile") {
        if (
          (
            await db.query(
              "SELECT id FROM users WHERE username=$1 AND id<>$2 UNION ALL SELECT user_id AS id FROM admin_credentials WHERE username=$1",
              [a.username, id],
            )
          ).rowCount
        )
          fail(409, "USERNAME_USED", "该用户名已被使用。");
        details.before = {
          username: u.username,
          name: u.name,
          note: u.admin_note,
        };
        details.after = { username: a.username, name: a.name, note: a.note };
        revoke = u.username !== a.username;
        await db.query(
          "UPDATE users SET username=$1,name=$2,admin_note=$3 WHERE id=$4",
          [a.username, a.name, a.note, id],
        );
        details.summary = revoke
          ? "已更新资料和用户名，旧登录会话已退出。"
          : "已更新账号资料。";
      } else if (a.action === "email") {
        if (a.email === u.email)
          fail(400, "UNCHANGED", "新邮箱与当前绑定邮箱相同。");
        if (
          (
            await db.query("SELECT id FROM users WHERE email=$1 AND id<>$2", [
              a.email,
              id,
            ])
          ).rowCount
        )
          fail(409, "EMAIL_USED", "该邮箱已绑定其他账号。");
        details.before = {
          email: u.email,
          verification: u.email_verification_method,
        };
        details.after = { email: a.email, verification: "admin" };
        await db.query(
          "UPDATE users SET email=$1,email_verified_at=now(),email_verification_method='admin' WHERE id=$2",
          [a.email, id],
        );
        await db.query(
          "UPDATE email_challenges SET state='consumed' WHERE email=ANY($1::text[]) AND state IN ('pending','sent')",
          [[u.email, a.email].filter(Boolean)],
        );
        revoke = true;
        details.summary =
          "管理员核验身份后更换绑定邮箱；未向新邮箱发送验证邮件。旧会话与相关验证码已失效。";
      } else if (a.action === "password") {
        if (!u.username || !u.email_verified_at)
          fail(
            400,
            "ACCOUNT_INCOMPLETE",
            "请先设置登录用户名并绑定已核验的邮箱，再重置密码。",
          );
        await db.query("UPDATE users SET password_hash=$1 WHERE id=$2", [
          await hashPassword(a.password),
          id,
        ]);
        await db.query(
          "UPDATE email_challenges SET state='consumed' WHERE email=$1 AND purpose='reset' AND state IN ('pending','sent')",
          [u.email],
        );
        revoke = true;
        details.summary = "管理员已重置密码，旧登录会话与找回验证码已失效。";
      } else {
        revoke = true;
        details.summary = "已强制退出该用户所有用户端登录会话。";
      }
      if (revoke)
        await db.query(
          "DELETE FROM sessions WHERE user_id=$1 AND scope='front'",
          [id],
        );
      await db.query(
        "UPDATE users SET account_revision=account_revision+1 WHERE id=$1",
        [id],
      );
      await db.query(
        "INSERT INTO admin_audit(id,actor_id,target_id,action,details,request_key,fingerprint) VALUES($1,$2,$3,$4,$5,$6,$7)",
        [
          randomUUID(),
          actor.id,
          id,
          "account_" + a.action,
          details,
          key,
          fingerprint,
        ],
      );
      return { ok: true, reused: false };
    });
  } catch (e: any) {
    if (e.code === "23505")
      fail(409, "ACCOUNT_CONFLICT", "用户名或邮箱已被使用，请刷新后重试。");
    throw e;
  }
}
export async function accountRecords(actor: User, id: string, url: URL) {
  requireAdmin(actor);
  if (!z.uuid().safeParse(id).success) fail(404, "NOT_FOUND", "用户不存在。");
  if (!(await pool().query("SELECT id FROM users WHERE id=$1", [id])).rowCount)
    fail(404, "NOT_FOUND", "用户不存在。");
  const page = Math.min(
    100000,
    Math.max(1, Math.floor(Number(url.searchParams.get("page"))) || 1),
  );
  const kind = url.searchParams.get("kind") === "logins" ? "logins" : "audit";
  const rows =
    kind === "logins"
      ? await pool().query(
          "SELECT id,username,method,created_at FROM user_login_events WHERE user_id=$1 ORDER BY created_at DESC,id LIMIT 20 OFFSET $2",
          [id, (page - 1) * 20],
        )
      : await pool().query(
          "SELECT a.id,a.action,a.details,a.created_at,a.actor_id,u.name AS actor_name FROM admin_audit a JOIN users u ON u.id=a.actor_id WHERE a.target_id=$1 ORDER BY a.created_at DESC,a.id LIMIT 20 OFFSET $2",
          [id, (page - 1) * 20],
        );
  const count = await pool().query(
    kind === "logins"
      ? "SELECT count(*)::int n FROM user_login_events WHERE user_id=$1"
      : "SELECT count(*)::int n FROM admin_audit WHERE target_id=$1",
    [id],
  );
  return { entries: rows.rows, total: count.rows[0].n, page, pageSize: 20 };
}
