import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { pool } from "../db";
import { User } from "../auth";
import { POLICY_VERSION, storageRoot } from "../config";
import { fail } from "../errors";
import { ensureUploadCapacity } from "./capacity";
const exec = promisify(execFile);
export async function uploadMedia(user: User, file: File) {
  const video = ["video/mp4", "video/quicktime"].includes(file.type),
    audio = ["audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav"].includes(
      file.type,
    );
  if (!video && !audio)
    fail(400, "INVALID_ASSET", "参考视频支持 MP4/MOV，音频支持 MP3/WAV。");
  if (file.size === 0 || file.size > (video ? 50 : 15) * 1024 * 1024)
    fail(
      400,
      "INVALID_ASSET",
      video ? "视频须不超过 50MB。" : "音频须不超过 15MB。",
    );
  const db = await pool().connect(),
    id = randomUUID(),
    dir = path.join(storageRoot, "uploads");
  const ext = video ? "mp4" : file.type.includes("wav") ? "wav" : "mp3",
    key = path.join("uploads", id + "." + ext),
    dest = path.join(storageRoot, key),
    tmp = dest + ".input";
  try {
    await db.query("BEGIN");
    const {
      rows: [u],
    } = await db.query("SELECT status FROM users WHERE id=$1 FOR UPDATE", [
      user.id,
    ]);
    if (u?.status !== "active") fail(401, "ACCOUNT_DISABLED", "账号已停用。");
    await ensureUploadCapacity(file.size);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(tmp, Buffer.from(await file.arrayBuffer()), {
      mode: 0o600,
    });
    const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg",
      ffprobe = path.join(path.dirname(ffmpeg), "ffprobe");
    let meta: any;
    try {
      const r = await exec(
        ffprobe,
        [
          "-v",
          "error",
          "-protocol_whitelist",
          "file,pipe",
          "-f",
          video ? "mov" : ext,
          "-show_streams",
          "-show_format",
          "-of",
          "json",
          tmp,
        ],
        { timeout: 20000, maxBuffer: 2 * 1024 * 1024 },
      );
      meta = JSON.parse(r.stdout);
    } catch {
      fail(
        400,
        "INVALID_MEDIA",
        "无法读取真实媒体内容，请使用正常的视频或音频文件。",
      );
    }
    const streams = meta.streams || [],
      vs = streams.filter((s: any) => s.codec_type === "video"),
      as = streams.filter((s: any) => s.codec_type === "audio");
    const duration = Number(meta.format?.duration),
      durationMs = Math.ceil(duration * 1000);
    if (!Number.isFinite(duration) || durationMs < 2000 || durationMs > 15000)
      fail(400, "INVALID_MEDIA", "参考视频和音频每段需为 2–15 秒。");
    const v = vs[0],
      width = video ? v?.width : 0,
      height = video ? v?.height : 0;
    if (video) {
      const [a, b] = String(v?.avg_frame_rate || "0/1")
          .split("/")
          .map(Number),
        fps = a / b;
      if (
        vs.length !== 1 ||
        !["h264", "hevc"].includes(v?.codec_name) ||
        width < 256 ||
        height < 256 ||
        width > 5760 ||
        height > 5760 ||
        width / height < 0.4 ||
        width / height > 2.5 ||
        !Number.isFinite(fps) ||
        fps < 23.976 ||
        fps > 60 ||
        as.some((s: any) => !["aac", "mp3"].includes(s.codec_name))
      )
        fail(
          400,
          "INVALID_MEDIA",
          "视频需要 H.264/H.265，256–5760 像素，比例 0.4–2.5，帧率 23.976–60。",
        );
    } else if (!as.length || vs.some((s: any) => !s.disposition?.attached_pic))
      fail(400, "INVALID_MEDIA", "请选择有效 MP3 或 WAV 音频。");
    try {
      await exec(
        ffmpeg,
        [
          "-v",
          "error",
          "-y",
          "-protocol_whitelist",
          "file,pipe",
          "-f",
          video ? "mov" : ext,
          "-i",
          tmp,
          ...(video ? ["-map", "0:v:0", "-map", "0:a:0?"] : ["-map", "0:a:0"]),
          "-c",
          "copy",
          "-map_metadata",
          "-1",
          ...(video ? ["-movflags", "+faststart"] : []),
          dest,
        ],
        { timeout: 30000, maxBuffer: 1024 * 1024 },
      );
    } catch {
      fail(400, "INVALID_MEDIA", "媒体整理失败，请更换文件。");
    }
    const bytes = (await fs.stat(dest)).size,
      name =
        file.name.replace(/[\x00-\x1f/\\]/g, "_").slice(0, 120) || "reference";
    const mime = video
      ? "video/mp4"
      : ext === "mp3"
        ? "audio/mpeg"
        : "audio/wav";
    await db.query(
      "INSERT INTO assets(id,owner_id,name,storage_key,mime,bytes,width,height,policy_version,rights_confirmed_at,media_kind,duration_ms) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,now(),$10,$11)",
      [
        id,
        user.id,
        name,
        key,
        mime,
        bytes,
        width,
        height,
        POLICY_VERSION,
        video ? "video" : "audio",
        durationMs,
      ],
    );
    await db.query("COMMIT");
    return {
      id,
      name,
      width,
      height,
      mediaKind: video ? "video" : "audio",
      durationMs,
    };
  } catch (e) {
    await db.query("ROLLBACK");
    await fs.unlink(dest).catch(() => {});
    throw e;
  } finally {
    await fs.unlink(tmp).catch(() => {});
    db.release();
  }
}
