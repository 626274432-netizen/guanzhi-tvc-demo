import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import { pool, transaction } from "../db";
import { hash, type SessionScope } from "./index";
import { recordUserLogin } from "./login-record";
import { assertRuntime, POLICY_VERSION } from "../config";
import { fail } from "../errors";
const derive = promisify(scrypt);
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const key = (await derive(password, salt, 64)) as Buffer;
  return `scrypt$${salt}$${key.toString("hex")}`;
}
export async function verifyPassword(password: string, encoded: string) {
  const [type, salt, digest] = encoded.split("$");
  if (
    type !== "scrypt" ||
    !/^[a-f0-9]{32}$/.test(salt ?? "") ||
    !/^[a-f0-9]{128}$/.test(digest ?? "")
  )
    return false;
  const key = (await derive(password, salt, 64)) as Buffer;
  return timingSafeEqual(key, Buffer.from(digest, "hex"));
}
const input = z
  .object({
    username: z
      .string()
      .trim()
      .transform((v) => v.normalize("NFKC").toLowerCase())
      .pipe(z.string().regex(/^[a-z0-9_]{3,64}$/)),
    password: z.string().min(1).max(128),
    consent: z.literal(true),
    policyVersion: z.literal(POLICY_VERSION),
  })
  .strict();
// Same work factor for unknown usernames, without maintaining plaintext dummy credentials.
const dummy = `scrypt$${"0".repeat(32)}$${"0".repeat(128)}`;
export async function loginAdmin(raw: unknown, scope: SessionScope = "admin") {
  assertRuntime();
  const parsed = input.safeParse(raw);
  if (!parsed.success)
    fail(
      400,
      "INVALID_LOGIN",
      "请填写管理员账号、密码，并同意使用与隐私说明。",
    );
  const b = parsed.data;
  // Committed separately so failed authentication cannot roll back its rate-limit counter.
  await transaction(async (db) => {
    for (const bucket of [
      "admin-password:global",
      "admin-password:" + b.username,
    ]) {
      await db.query(
        "INSERT INTO login_attempts(bucket,count,window_at) VALUES($1,0,now()) ON CONFLICT DO NOTHING",
        [bucket],
      );
      const {
        rows: [r],
      } = await db.query(
        "SELECT * FROM login_attempts WHERE bucket=$1 FOR UPDATE",
        [bucket],
      );
      if (Date.now() - new Date(r.window_at).getTime() > 60000)
        await db.query(
          "UPDATE login_attempts SET count=1,window_at=now() WHERE bucket=$1",
          [bucket],
        );
      else {
        if (r.count >= (bucket.endsWith(":global") ? 30 : 10))
          fail(429, "RATE_LIMITED", "尝试较多，请一分钟后重试。");
        await db.query(
          "UPDATE login_attempts SET count=count+1 WHERE bucket=$1",
          [bucket],
        );
      }
    }
  });
  const {
    rows: [credential],
  } = await pool().query(
    "SELECT c.* FROM admin_credentials c JOIN users u ON u.id=c.user_id WHERE c.username=$1 AND u.role='admin' AND u.is_owner AND u.status='active'",
    [b.username],
  );
  const valid = await verifyPassword(
    b.password,
    credential?.password_hash ?? dummy,
  );
  if (!credential || !valid)
    fail(401, "INVALID_CREDENTIALS", "管理员账号或密码不正确。");
  return transaction(async (db) => {
    const { rows } = await db.query(
      "SELECT c.user_id FROM admin_credentials c JOIN users u ON u.id=c.user_id WHERE c.user_id=$1 AND c.password_hash=$2 AND c.username=$3 AND u.role='admin' AND u.is_owner AND u.status='active' FOR UPDATE OF c,u",
      [credential.user_id, credential.password_hash, b.username],
    );
    if (!rows.length)
      fail(401, "INVALID_CREDENTIALS", "管理员账号或密码不正确。");
    const token = randomBytes(32).toString("hex");
    await db.query(
      "INSERT INTO sessions(token_hash,user_id,expires_at,policy_version,scope) VALUES($1,$2,now()+interval '12 hours',$3,$4)",
      [hash(token), credential.user_id, POLICY_VERSION, scope],
    );
    if (scope === "front")
      await recordUserLogin(db, credential.user_id, b.username, "password");
    return token;
  });
}
