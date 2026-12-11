import { recordUserLogin } from "./login-record";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { pool, transaction } from "../db";
import { hash } from "./index";
import { verifyPassword, loginAdmin } from "./admin-password";
import { fail } from "../errors";
import { POLICY_VERSION, assertRuntime } from "../config";
export const usernameSchema = z
  .string()
  .trim()
  .transform((v) => v.normalize("NFKC").toLowerCase())
  .pipe(z.string().regex(/^[a-z0-9_\-\u4e00-\u9fff]{2,32}$/))
  .refine(
    (v) =>
      !["admin", "administrator", "guanzhi_admin", "superadmin"].includes(v),
  );
export const passwordSchema = z
  .string()
  .min(8)
  .max(128)
  .regex(/[A-Za-z]/)
  .regex(/[0-9]/);
const dummy = `scrypt$${"0".repeat(32)}$${"0".repeat(128)}`;
export async function loginUser(raw: unknown) {
  assertRuntime();
  const p = z
    .object({
      username: z
        .string()
        .trim()
        .max(64)
        .transform((v) => v.normalize("NFKC").toLowerCase()),
      password: z.string().min(1).max(128),
      consent: z.literal(true),
      policyVersion: z.literal(POLICY_VERSION),
    })
    .strict()
    .safeParse(raw);
  if (!p.success)
    fail(400, "INPUT", "请输入用户名和密码，并同意使用与隐私说明。");
  const a = p.data;
  await transaction(async (db) => {
    for (const bucket of [
      "user-password:global",
      "user-password:account:" + hash(a.username),
    ]) {
      await db.query(
        "INSERT INTO login_attempts(bucket,count,window_at) VALUES($1,0,now()) ON CONFLICT DO NOTHING",
        [bucket],
      );
      const r = (
        await db.query(
          "SELECT * FROM login_attempts WHERE bucket=$1 FOR UPDATE",
          [bucket],
        )
      ).rows[0];
      if (Date.now() - new Date(r.window_at).getTime() > 60000)
        await db.query(
          "UPDATE login_attempts SET count=1,window_at=now() WHERE bucket=$1",
          [bucket],
        );
      else {
        if (r.count >= (bucket === "user-password:global" ? 60 : 10))
          fail(429, "RATE_LIMITED", "尝试较多，请一分钟后重试。");
        await db.query(
          "UPDATE login_attempts SET count=count+1 WHERE bucket=$1",
          [bucket],
        );
      }
    }
  });
  // Resolve administrator credentials first, using the same verifier and rate
  // limits as the backend. The frontend endpoint still issues only a front session.
  if (
    (
      await pool().query("SELECT 1 FROM admin_credentials WHERE username=$1", [
        a.username,
      ])
    ).rowCount
  ) {
    return loginAdmin(a, "front");
  }
  const u = (
    await pool().query(
      "SELECT id,password_hash FROM users WHERE username=$1 AND role='user' AND NOT is_owner AND status='active' AND email_verified_at IS NOT NULL",
      [a.username],
    )
  ).rows[0];
  const valid = await verifyPassword(a.password, u?.password_hash || dummy);
  if (!u?.password_hash || !valid)
    fail(
      401,
      "INVALID_CREDENTIALS",
      "用户名或密码不正确。如忘记密码，请通过注册邮箱找回。",
    );
  return transaction(async (db) => {
    const fresh = (
      await db.query(
        "SELECT id FROM users WHERE id=$1 AND password_hash=$2 AND username=$3 AND role='user' AND NOT is_owner AND status='active' AND email_verified_at IS NOT NULL FOR UPDATE",
        [u.id, u.password_hash, a.username],
      )
    ).rows[0];
    if (!fresh)
      fail(401, "INVALID_CREDENTIALS", "账号状态或密码已变更，请重新登录。");
    const token = randomBytes(32).toString("hex");
    await db.query(
      "INSERT INTO sessions(token_hash,user_id,expires_at,policy_version,scope) VALUES($1,$2,now()+interval '12 hours',$3,'front')",
      [hash(token), u.id, POLICY_VERSION],
    );
    await recordUserLogin(db, u.id, a.username, "password");
    return token;
  });
}
