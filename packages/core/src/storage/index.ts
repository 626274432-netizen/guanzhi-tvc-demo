import { uploadMedia } from "./media";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sharp, { type Metadata } from "sharp";
import { pool } from "../db";
import { User } from "../auth";
import { POLICY_VERSION, storageRoot } from "../config";
import { fail } from "../errors";
import { ensureUploadCapacity } from "./capacity";
export async function uploadAsset(
  user: User,
  file: File,
  rights: string | null,
) {
  if (rights !== "true") fail(400, "RIGHTS_REQUIRED", "上传前请确认素材权属。");
  if (!file.type.startsWith("image/")) return uploadMedia(user, file);
  if (file.size > 10 * 1024 * 1024 || file.size === 0)
    fail(400, "INVALID_ASSET", "图片需大于 0 且不超过 10MB。");
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
    fail(400, "INVALID_ASSET", "仅支持 JPG、PNG 和 WebP 图片。");
  // 同用户上传串行化，容量上限检查与写库统一，限制本地磁盘占用。
  const db = await pool().connect();
  let key: string | undefined;
  try {
    await db.query("BEGIN");
    const {
      rows: [account],
    } = await db.query("SELECT status FROM users WHERE id=$1 FOR UPDATE", [
      user.id,
    ]);
    if (account?.status !== "active")
      fail(401, "ACCOUNT_DISABLED", "账号已停用，请联系管理员。");
    await ensureUploadCapacity(file.size);
    const input = Buffer.from(await file.arrayBuffer());
    let metadata: Metadata;
    try {
      metadata = await sharp(input, {
        limitInputPixels: 24_000_000,
      }).metadata();
    } catch {
      fail(400, "INVALID_IMAGE", "文件内容不是可读取的图片，或像素数量过大。");
    }
    if (
      !["jpeg", "png", "webp"].includes(metadata.format || "") ||
      !metadata.width ||
      !metadata.height ||
      metadata.width < 256 ||
      metadata.height < 256 ||
      metadata.width > 5760 ||
      metadata.height > 5760 ||
      metadata.width / metadata.height < 0.4 ||
      metadata.width / metadata.height > 2.5 ||
      (metadata.pages || 1) > 1
    )
      fail(
        400,
        "INVALID_IMAGE",
        "请使用单帧图片，边长 256–5760 像素，宽高比 0.4–2.5。",
      );
    const id = randomUUID();
    key = path.join("uploads", id + ".png");
    const absolute = path.join(storageRoot, key);
    await fs.mkdir(path.dirname(absolute), { recursive: true });
    const result = await sharp(input, { limitInputPixels: 24_000_000 })
      .rotate()
      .png()
      .toFile(absolute); // 默认不保留 EXIF/GPS。
    const name =
      file.name.replace(/[\x00-\x1f/\\]/g, "_").slice(0, 120) || "image";
    await db.query(
      "INSERT INTO assets(id,owner_id,name,storage_key,mime,bytes,width,height,policy_version,rights_confirmed_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,now())",
      [
        id,
        user.id,
        name,
        key,
        "image/png",
        result.size,
        result.width,
        result.height,
        POLICY_VERSION,
      ],
    );
    await db.query("COMMIT");
    return {
      id,
      name,
      width: result.width,
      height: result.height,
      mediaKind: "image",
      durationMs: null,
    };
  } catch (e) {
    await db.query("ROLLBACK");
    if (key) await fs.unlink(path.join(storageRoot, key)).catch(() => {});
    throw e;
  } finally {
    db.release();
  }
}
export async function getAsset(user: User, id: string) {
  if (!/^[a-f\d-]{36}$/i.test(id)) fail(404, "NOT_FOUND", "素材不存在。");
  const {
    rows: [a],
  } = await pool().query("SELECT * FROM assets WHERE id=$1 AND owner_id=$2", [
    id,
    user.id,
  ]);
  if (!a) fail(404, "NOT_FOUND", "素材不存在或无访问权限。");
  return a;
}
export async function readPrivateFile(key: string) {
  const p = path.resolve(storageRoot, key);
  if (!p.startsWith(storageRoot + path.sep))
    fail(404, "NOT_FOUND", "文件不存在。");
  try {
    return await fs.readFile(p);
  } catch {
    fail(404, "FILE_NOT_READY", "文件尚未就绪或已被清理。");
  }
}
