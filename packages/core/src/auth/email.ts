import { emailSecret } from "./email-secret";
import { recordUserLogin } from "./login-record";
import { hashPassword } from "./admin-password";
import { usernameSchema, passwordSchema } from "./user-password";
import {
  randomUUID,
  randomInt,
  randomBytes,
  createHmac,
  timingSafeEqual,
} from "node:crypto";
import { z } from "zod";
import { POLICY_VERSION } from "../config";
import { pool, transaction } from "../db";
import { fail } from "../errors";
import { sendCode, mailReady } from "../mail";
import { settings, grantSignup } from "../memberships";
import { hash } from "./index";
function digest(id: string, code: string) {
  return createHmac("sha256", emailSecret())
    .update(id + ":" + code)
    .digest("hex");
}
const emailSchema = z.string().trim().toLowerCase().email().max(254);
const purposeSchema = z.enum(["register", "reset"]);
export async function emailStatus() {
  const s = await settings();
  return {
    configured: mailReady(),
    registrationEnabled: s.registration_enabled,
    giftVideo: s.gift_video,
    giftImage: s.gift_image,
    policyVersion: POLICY_VERSION,
  };
}
export async function requestEmailCode(
  raw: any,
  deliver: typeof sendCode = sendCode,
) {
  const p = z
    .object({
      email: emailSchema,
      purpose: purposeSchema,
      consent: z.literal(true),
      policyVersion: z.literal(POLICY_VERSION),
      emailPolicyVersion: z.literal("email-2026-10-01"),
    })
    .safeParse(raw);
  if (!p.success)
    fail(400, "INPUT", "请填写有效邮箱，并同意使用约定和隐私说明。");
  const { email, purpose } = p.data;
  if (!mailReady())
    fail(503, "MAIL_UNAVAILABLE", "邮箱服务尚未配置，请联系管理员。");
  const id = randomUUID(),
    code = String(randomInt(0, 1000000)).padStart(6, "0");
  await transaction(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(7142315)");
    if (purpose === "register" && !(await settings(db)).registration_enabled)
      fail(403, "REGISTER_CLOSED", "注册暂未开放。");
    const r = (
      await db.query(
        `SELECT count(*)::int n,max(created_at) latest FROM email_challenges WHERE email=$1 AND created_at>now()-interval '1 hour'`,
        [email],
      )
    ).rows[0];
    const global = (
      await db.query(
        `SELECT count(*)::int n FROM email_challenges WHERE created_at>now()-interval '1 hour'`,
      )
    ).rows[0];
    if (
      r.n >= 5 ||
      (r.latest && Date.now() - new Date(r.latest).getTime() < 60000) ||
      global.n >= 100
    )
      fail(
        429,
        "EMAIL_LIMIT",
        "验证码请求较多，请稍后再试。每次发送至少间隔60秒。",
      );
    await db.query(
      `INSERT INTO email_challenges(id,email,purpose,digest,state,expires_at) VALUES($1,$2,$3,$4,'pending',now()+interval '10 minutes')`,
      [id, email, purpose, digest(id, code)],
    );
  });
  try {
    await deliver(email, code, purpose);
  } catch {
    await pool().query(
      `UPDATE email_challenges SET state='failed' WHERE id=$1`,
      [id],
    );
    fail(503, "MAIL_FAILED", "验证码邮件发送失败，请稍后重试或联系管理员。");
  }
  const sent = await transaction(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(7142315)");
    const current = (
      await db.query(
        "SELECT state FROM email_challenges WHERE id=$1 FOR UPDATE",
        [id],
      )
    ).rows[0];
    if (current?.state !== "pending") return false;
    await db.query(
      `UPDATE email_challenges SET state='consumed' WHERE email=$1 AND purpose=$2 AND id<>$3 AND state IN ('sent','pending')`,
      [email, purpose, id],
    );
    await db.query(`UPDATE email_challenges SET state='sent' WHERE id=$1`, [
      id,
    ]);
    return true;
  });
  if (!sent)
    fail(409, "EMAIL_REPLACED", "本次验证码已被后续操作替代，请重新获取。");
  return { challengeId: id, retryAfter: 60, expiresIn: 600 };
}
export async function verifyEmail(raw: any) {
  const p = z
    .object({
      email: emailSchema,
      purpose: purposeSchema,
      challengeId: z.uuid(),
      code: z.string().regex(/^\d{6}$/),
      username: usernameSchema.optional(),
      password: passwordSchema,
      passwordConfirm: z.string(),
      consent: z.literal(true),
      policyVersion: z.literal(POLICY_VERSION),
      emailPolicyVersion: z.literal("email-2026-10-01"),
    })
    .refine((a) => a.password === a.passwordConfirm, {
      message: "两次密码不一致",
    })
    .refine((a) => a.purpose !== "register" || !!a.username, {
      message: "请填写用户名",
    })
    .safeParse(raw);
  if (!p.success)
    fail(
      400,
      "INPUT",
      "请填写有效用户名、邮箱与6位验证码；密码至少8位并包含字母和数字，两次密码须一致。",
    );
  const a = p.data;
  // Commit failed attempts instead of rolling them back with an exception.
  const result = await transaction(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(7142315)");
    const c = (
      await db.query(
        `SELECT *,expires_at>now() AS valid FROM email_challenges WHERE id=$1 FOR UPDATE`,
        [a.challengeId],
      )
    ).rows[0];
    if (
      !c ||
      c.email !== a.email ||
      c.purpose !== a.purpose ||
      c.state !== "sent" ||
      !c.valid ||
      c.attempts >= 5
    )
      return { error: "验证码已失效，请重新获取。" };
    await db.query(
      "UPDATE email_challenges SET attempts=attempts+1 WHERE id=$1",
      [c.id],
    );
    if (
      !timingSafeEqual(
        Buffer.from(c.digest, "hex"),
        Buffer.from(digest(c.id, a.code), "hex"),
      )
    )
      return { error: "验证码不正确，请检查邮件。最多可尝试5次。" };
    let u = (
      await db.query("SELECT * FROM users WHERE email=$1 FOR UPDATE", [a.email])
    ).rows[0];
    if (a.purpose === "register") {
      if (!(await settings(db)).registration_enabled)
        return { error: "注册暂未开放。" };
      if (u)
        return { error: "该邮箱已注册，请使用用户名和密码登录，或找回密码。" };
      if (
        (
          await db.query(
            "SELECT id FROM users WHERE username=$1 UNION ALL SELECT user_id AS id FROM admin_credentials WHERE username=$1",
            [a.username],
          )
        ).rowCount
      )
        return { error: "该用户名已被使用，请换一个。" };
      const id = randomUUID();
      await db.query(
        `INSERT INTO users(id,name,role,invite_hash,available,points_available,real_generation_enabled,email,email_verified_at,username,password_hash)
     VALUES($1,$2,'user',$3,0,0,true,$4,now(),$2,$5)`,
        [
          id,
          a.username!,
          hash(randomBytes(32).toString("hex")),
          a.email,
          await hashPassword(a.password),
        ],
      );
      await db.query(
        "UPDATE users SET email_verification_method='email' WHERE id=$1",
        [id],
      );
      await grantSignup(db, id);
      u = { id, status: "active" };
    } else {
      if (!u || u.role !== "user" || u.is_owner || !u.email_verified_at)
        return { error: "该邮箱没有可找回的用户账号，请确认注册邮箱。" };
      if (u.status !== "active") return { error: "账号已停用，请联系管理员。" };
      await db.query(
        "UPDATE users SET password_hash=$1,email_verification_method='email',email_verified_at=now(),account_revision=account_revision+1 WHERE id=$2",
        [await hashPassword(a.password), u.id],
      );
      await db.query(
        "DELETE FROM sessions WHERE user_id=$1 AND scope='front'",
        [u.id],
      );
      await db.query(
        "UPDATE email_challenges SET state='consumed' WHERE email=$1 AND purpose='reset' AND state IN ('sent','pending')",
        [a.email],
      );
      return { username: u.username };
    }
    if (u.status !== "active") return { error: "账号已停用，请联系管理员。" };
    await db.query(`UPDATE email_challenges SET state='consumed' WHERE id=$1`, [
      c.id,
    ]);
    const token = randomBytes(32).toString("hex");
    await db.query(
      `INSERT INTO sessions(token_hash,user_id,expires_at,policy_version,scope) VALUES($1,$2,now()+interval '12 hours',$3,'front')`,
      [hash(token), u.id, POLICY_VERSION],
    );
    await recordUserLogin(db, u.id, a.username!, "register");
    return { token };
  });
  if ("error" in result) fail(400, "EMAIL_VERIFY", result.error!);
  if ("username" in result) return { username: result.username as string };
  return result.token!;
}
