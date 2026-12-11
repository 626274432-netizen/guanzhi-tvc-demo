import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { z } from "zod";
import { pool, transaction } from "../db";
import { hash, sessionCookie, type User } from "./index";
import { hashPassword, verifyPassword } from "./admin-password";
import { passwordSchema } from "./user-password";
import { POLICY_VERSION } from "../config";
import { fail } from "../errors";

export async function accountProfile(user: User) {
  const u = (
    await pool().query(
      `SELECT u.name,coalesce(c.username,u.username) AS username,u.email,
    u.email_verified_at AS "emailVerifiedAt",u.created_at AS "createdAt",u.last_login_at AS "lastLoginAt",
    u.account_revision AS revision,u.avatar_image IS NOT NULL AS "hasAvatar",
    coalesce(c.password_hash,u.password_hash) IS NOT NULL AS "hasPassword",u.role
    FROM users u LEFT JOIN admin_credentials c ON c.user_id=u.id WHERE u.id=$1`,
      [user.id],
    )
  ).rows[0];
  return u;
}
export async function accountAvatar(user: User) {
  return (
    await pool().query("SELECT avatar_image FROM users WHERE id=$1", [user.id])
  ).rows[0]?.avatar_image as Buffer | null;
}
// Recheck the active session inside the same transaction as the mutation.
async function lockAccount(db: any, user: User, req: Request) {
  const u = (
    await db.query("SELECT * FROM users WHERE id=$1 FOR UPDATE", [user.id])
  ).rows[0];
  const token = (req.headers.get("cookie") || "")
    .split(";")
    .map((v) => v.trim())
    .find((v) => v.startsWith(sessionCookie("front") + "="))
    ?.slice(sessionCookie("front").length + 1);
  const active =
    token &&
    (
      await db.query(
        "SELECT 1 FROM sessions WHERE token_hash=$1 AND user_id=$2 AND scope='front' AND expires_at>now() AND policy_version=$3",
        [hash(token), user.id, POLICY_VERSION],
      )
    ).rowCount;
  if (!u || u.status !== "active" || !active)
    fail(401, "AUTH_REQUIRED", "登录状态已变更，请重新登录。");
  return u;
}
export async function saveProfile(user: User, raw: unknown, req: Request) {
  const p = z
    .object({
      name: z.string().trim().min(1).max(50),
      revision: z.number().int().nonnegative(),
      avatar: z.string().max(2800000).nullable().optional(),
    })
    .strict()
    .safeParse(raw);
  if (!p.success)
    fail(
      400,
      "INPUT",
      "昵称为1–50字，头像仅支持2MB以内的 JPG、PNG、WebP 图片。",
    );
  let avatar: Buffer | null | undefined;
  if (p.data.avatar === null) avatar = null;
  else if (p.data.avatar !== undefined) {
    if (
      !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(
        p.data.avatar,
      )
    )
      fail(400, "INPUT", "请选择 JPG、PNG 或 WebP 头像。");
    const bytes = Buffer.from(p.data.avatar.split(",")[1], "base64");
    if (bytes.length > 2 * 1024 * 1024) fail(400, "INPUT", "头像不能超过2MB。");
    try {
      const decoder = sharp(bytes, { limitInputPixels: 16000000 });
      const meta = await decoder.metadata();
      if (
        !["jpeg", "png", "webp"].includes(meta.format || "") ||
        (meta.pages || 1) > 1
      )
        throw Error();
      avatar = await decoder
        .rotate()
        .resize(256, 256, { fit: "cover" })
        .png()
        .toBuffer();
    } catch {
      fail(
        400,
        "INPUT",
        "头像图片无法读取，请换一张静态图片（不超过1600万像素）。",
      );
    }
  }
  await transaction(async (db) => {
    const u = await lockAccount(db, user, req);
    if (u.account_revision !== p.data.revision)
      fail(409, "STALE_ACCOUNT", "资料已更新，请刷新个人中心后再保存。");
    await db.query(
      `UPDATE users SET name=$2,account_revision=account_revision+1${avatar !== undefined ? ",avatar_image=$3" : ""} WHERE id=$1`,
      avatar !== undefined
        ? [user.id, p.data.name, avatar]
        : [user.id, p.data.name],
    );
    await db.query(
      "INSERT INTO self_account_events(id,user_id,action) VALUES($1,$2,'profile')",
      [randomUUID(), user.id],
    );
  });
  return accountProfile(user);
}
export async function changeOwnPassword(
  user: User,
  raw: unknown,
  req: Request,
) {
  const p = z
    .object({
      currentPassword: z.string().min(1).max(128),
      password: passwordSchema,
      passwordConfirm: z.string().max(128),
    })
    .strict()
    .safeParse(raw);
  if (!p.success)
    fail(400, "INPUT", "新密码至少8位且包含字母和数字，请填写当前密码。");
  if (p.data.password !== p.data.passwordConfirm)
    fail(400, "INPUT", "两次输入的新密码不一致。");
  if (p.data.password === p.data.currentPassword)
    fail(400, "INPUT", "新密码不能与当前密码相同。");
  // Persist attempts separately; invalid old passwords cannot undo rate limiting.
  await transaction(async (db) => {
    const bucket = "self-password:" + user.id;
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
    if (Date.now() - new Date(r.window_at).getTime() > 600000)
      await db.query(
        "UPDATE login_attempts SET count=1,window_at=now() WHERE bucket=$1",
        [bucket],
      );
    else {
      if (r.count >= 5)
        fail(429, "RATE_LIMITED", "修改尝试较多，请10分钟后再试。");
      await db.query(
        "UPDATE login_attempts SET count=count+1 WHERE bucket=$1",
        [bucket],
      );
    }
  });
  const credential = (
    await pool().query(
      "SELECT coalesce(c.password_hash,u.password_hash) AS password_hash FROM users u LEFT JOIN admin_credentials c ON c.user_id=u.id WHERE u.id=$1",
      [user.id],
    )
  ).rows[0];
  if (
    !credential?.password_hash ||
    !(await verifyPassword(p.data.currentPassword, credential.password_hash))
  )
    fail(400, "INVALID_PASSWORD", "当前密码不正确。");
  const encoded = await hashPassword(p.data.password);
  await transaction(async (db) => {
    const u = await lockAccount(db, user, req);
    const c = (
      await db.query(
        "SELECT password_hash FROM admin_credentials WHERE user_id=$1 FOR UPDATE",
        [user.id],
      )
    ).rows[0];
    if ((c?.password_hash || u.password_hash) !== credential.password_hash)
      fail(409, "STALE_ACCOUNT", "密码已发生变更，请重新登录。");
    if (c)
      await db.query(
        "UPDATE admin_credentials SET password_hash=$2 WHERE user_id=$1",
        [user.id, encoded],
      );
    else
      await db.query("UPDATE users SET password_hash=$2 WHERE id=$1", [
        user.id,
        encoded,
      ]);
    await db.query(
      "UPDATE users SET account_revision=account_revision+1 WHERE id=$1",
      [user.id],
    );
    await db.query("DELETE FROM sessions WHERE user_id=$1", [user.id]);
    await db.query(
      "UPDATE email_challenges SET state='consumed' WHERE email=$1 AND state IN ('pending','sent')",
      [u.email],
    );
    await db.query(
      "INSERT INTO self_account_events(id,user_id,action) VALUES($1,$2,'password')",
      [randomUUID(), user.id],
    );
  });
  return { ok: true, relogin: true };
}
