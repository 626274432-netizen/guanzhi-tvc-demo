import { isDemo } from "../demo";
import { finishEntitlement } from "../memberships";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { randomUUID, createHash } from "node:crypto";
import { pool, transaction } from "../db";
import { storageRoot } from "../config";
import { movePoints } from "../points";
import { requestImage, imageBills, ImageCallError } from "./provider";
import { resolvePoster, posterReceiptFile } from "./index";
import { matchedImageBill } from "./schema";
async function state(
  id: string,
  s: string,
  message: string | null,
  details: unknown = {},
) {
  await transaction(async (db) => {
    const changed = await db.query(
      "UPDATE poster_tasks SET state=$2,message=$3,updated_at=now() WHERE id=$1 AND state NOT IN ('succeeded','failed')",
      [id, s, message],
    );
    if (!changed.rowCount) return;
    await db.query(
      "INSERT INTO poster_events(task_id,state,details) VALUES($1,$2,$3)",
      [id, s, details],
    );
  });
}
async function release(t: any, message: string) {
  await transaction(async (db) => {
    const {
      rows: [row],
    } = await db.query(
      "SELECT state FROM poster_tasks WHERE id=$1 FOR UPDATE",
      [t.id],
    );
    if (["failed", "succeeded"].includes(row.state)) return;
    if (t.price_snapshot?.billingMode === "counts")
      await finishEntitlement(db, t.owner_id, t.id, false);
    if (Number(t.reserved_units) > 0)
      await movePoints(db, {
        ownerId: t.owner_id,
        posterTaskId: t.id,
        event: "release",
        units: Number(t.reserved_units),
        availableDelta: Number(t.reserved_units),
        reservedDelta: -Number(t.reserved_units),
        reason: "海报任务未受理，退回预留",
      });
    await db.query(
      "UPDATE poster_tasks SET state='failed',message=$2,updated_at=now() WHERE id=$1",
      [t.id, message],
    );
    await db.query(
      "INSERT INTO poster_events(task_id,state) VALUES($1,'failed')",
      [t.id],
    );
  });
}
async function saveOutputs(t: any, receipt: any) {
  const data = receipt.data?.data;
  if (!Array.isArray(data) || !data.length || data.length > 10)
    throw Error("IMAGE_RESULTS_INVALID");
  for (let i = 0; i < data.length; i++) {
    if (
      (
        await pool().query(
          "SELECT id FROM poster_images WHERE task_id=$1 AND position=$2",
          [t.id, i],
        )
      ).rowCount
    )
      continue;
    const b64 = data[i].b64_json;
    if (
      typeof b64 !== "string" ||
      b64.length > 40 * 1024 * 1024 ||
      !/^[A-Za-z0-9+/\r\n]+=*$/.test(b64)
    )
      throw Error("IMAGE_DATA_INVALID");
    const original = Buffer.from(b64, "base64"),
      meta = await sharp(original, { limitInputPixels: 24_000_000 }).metadata();
    if (
      !meta.width ||
      !meta.height ||
      !["png", "jpeg", "webp"].includes(meta.format || "")
    )
      throw Error("IMAGE_FORMAT_INVALID");
    const id = randomUUID(),
      prefix = path.join("posters", t.id, id),
      originalKey = prefix + ".original." + meta.format,
      outputKey = prefix + ".png";
    // 上游原文件按字节保存供后续编辑；交付副本加明确的 AI 画面标识，不声称具有 C2PA 认证。
    await fs.writeFile(path.join(storageRoot, originalKey), original, {
      mode: 0o600,
    });
    const font = Math.max(14, Math.round(meta.width / 65)),
      markW = font * 9,
      markH = font * 2;
    const svg = Buffer.from(
      `<svg width="${markW}" height="${markH}"><rect width="100%" height="100%" rx="8" fill="#0b2545" fill-opacity=".65"/><text x="${font / 2}" y="${font * 1.4}" fill="white" font-size="${font}" font-family="sans-serif">${isDemo() ? "DEMO SAMPLE" : "AI generated"}</text></svg>`,
    );
    const bytes = await sharp(original)
      .rotate()
      .composite([{ input: svg, gravity: "southeast" }])
      .png()
      .toBuffer();
    await fs.writeFile(path.join(storageRoot, outputKey), bytes, {
      mode: 0o600,
    });
    await pool().query(
      "INSERT INTO poster_images(id,task_id,owner_id,position,original_key,output_key,width,height,bytes,sha256) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(task_id,position) DO NOTHING",
      [
        id,
        t.id,
        t.owner_id,
        i,
        originalKey,
        outputKey,
        meta.width,
        meta.height,
        bytes.length,
        createHash("sha256").update(bytes).digest("hex"),
      ],
    );
  }
}
export async function advancePoster(
  deps: {
    requestImage?: typeof requestImage;
    imageBills?: typeof imageBills;
  } = {},
) {
  const lock = await pool().connect();
  try {
    const {
      rows: [l],
    } = await lock.query("SELECT pg_try_advisory_lock(7142311) locked");
    if (!l.locked) return;
    // 同步上游没有可查询的任务 ID。进程中断后只读已保存回执，绝不自动再次扣费生成。
    const { rows: interrupted } = await pool().query(
      "SELECT id FROM poster_tasks WHERE state='generating' AND price_snapshot->>'provider'='128api' AND started_at<now()-interval '12 minutes'",
    );
    for (const t of interrupted) {
      const exists = await fs.access(await posterReceiptFile(t.id)).then(
        () => true,
        () => false,
      );
      await state(
        t.id,
        exists ? "saving" : "submission_unknown",
        exists
          ? null
          : "生成连接中断，提交结果待管理员核对；不会自动再次生成。",
      );
    }
    const {
      rows: [t],
    } = await pool().query(
      "SELECT * FROM poster_tasks WHERE price_snapshot->>'provider'='128api' AND (state IN ('accepted','saving') OR (state='billing_pending' AND updated_at<now()-interval '1 minute')) ORDER BY created_at LIMIT 1",
    );
    if (!t) return;
    const receiptFile = await posterReceiptFile(t.id);
    let receipt: any;
    if (t.state === "accepted") {
      const {
        rows: [u],
      } = await pool().query("SELECT * FROM users WHERE id=$1", [t.owner_id]);
      if (u?.status !== "active" || !u.real_generation_enabled) {
        await release(t, "账号未开通真实生成，任务未提交。");
        return;
      }
      let resolved;
      try {
        resolved = await resolvePoster(
          { ...u, available: 0, reserved: 0 },
          t.request,
          true,
        );
      } catch {
        await release(t, "参考素材或原图已不可用，任务未提交。");
        return;
      }
      await pool().query(
        "UPDATE poster_tasks SET state='generating',started_at=now(),updated_at=now() WHERE id=$1",
        [t.id],
      );
      await pool().query(
        "INSERT INTO poster_events(task_id,state) VALUES($1,'generating')",
        [t.id],
      );
      try {
        await fs.mkdir(path.dirname(receiptFile), {
          recursive: true,
          mode: 0o700,
        });
        receipt = await (deps.requestImage ?? requestImage)(
          t.request,
          resolved.images,
          resolved.mask,
        );
        await fs.writeFile(receiptFile + ".tmp", JSON.stringify(receipt), {
          mode: 0o600,
        });
        await fs.rename(receiptFile + ".tmp", receiptFile);
        await pool().query(
          "UPDATE poster_tasks SET upstream_request_id=$2 WHERE id=$1",
          [t.id, receipt.requestId],
        );
        await state(t.id, "saving", null);
      } catch (e) {
        const error = e instanceof ImageCallError ? e : null;
        if (error?.requestId)
          await pool().query(
            "UPDATE poster_tasks SET upstream_request_id=$2 WHERE id=$1",
            [t.id, error.requestId],
          );
        if (error && !error.uncertain)
          await release(
            t,
            error.code === "IMAGE_ACCOUNT_QUOTA_EMPTY"
              ? "图片生成服务暂不可用，本次未受理，请联系管理员。"
              : error.code === "IMAGE_RATE_LIMIT"
                ? "图片生成服务当前请求过于频繁，本次未生成，占用已退回。请稍后再提交。"
                : "图片生成请求未受理。请调整参数或联系管理员。",
          );
        else
          await state(
            t.id,
            "submission_unknown",
            "图片通道返回异常或连接中断，结果与费用待管理员核对。不会自动重复生成。",
            { code: error?.code || "RECEIPT_SAVE_ERROR" },
          );
        return;
      }
    }
    try {
      receipt ??= JSON.parse(await fs.readFile(receiptFile, "utf8"));
      await saveOutputs(t, receipt);
    } catch {
      await state(
        t.id,
        "save_failed",
        "结果保存待恢复，点击“重试保存”只会处理原回执，不会重新生成。",
      );
      return;
    }
    if (["platform-paid", "counts"].includes(t.price_snapshot?.billingMode)) {
      await transaction(async (db) => {
        const {
          rows: [current],
        } = await db.query(
          "SELECT state FROM poster_tasks WHERE id=$1 FOR UPDATE",
          [t.id],
        );
        if (["succeeded", "failed"].includes(current.state)) return;
        if (t.price_snapshot?.billingMode === "counts")
          await finishEntitlement(db, t.owner_id, t.id, true);
        const result = {
          provider: "128api",
          billingMode: t.price_snapshot.billingMode,
          requestId: receipt.requestId,
        };
        await db.query(
          "UPDATE poster_tasks SET state='succeeded',receipt=$2,settled_units=0,message=NULL,updated_at=now() WHERE id=$1",
          [t.id, result],
        );
        await db.query(
          "INSERT INTO poster_events(task_id,state,details) VALUES($1,'succeeded',$2)",
          [t.id, { ...result, visibleMark: true }],
        );
      });
      return;
    }
    let bill = t.receipt;
    try {
      bill ??= matchedImageBill(
        await (deps.imageBills ?? imageBills)(),
        receipt.requestId,
        t.price_snapshot,
      );
    } catch {}
    if (!bill) {
      await state(
        t.id,
        "billing_pending",
        "旧版图片已保存，原任务记录待管理员核对。",
      );
      return;
    }
    await transaction(async (db) => {
      const {
        rows: [current],
      } = await db.query(
        "SELECT state FROM poster_tasks WHERE id=$1 FOR UPDATE",
        [t.id],
      );
      if (["succeeded", "failed"].includes(current.state)) return;
      await movePoints(db, {
        ownerId: t.owner_id,
        posterTaskId: t.id,
        event: "settle",
        units: bill.units,
        availableDelta: Number(t.reserved_units) - bill.units,
        reservedDelta: -Number(t.reserved_units),
        reason: "Image 2 海报按 128api 账单结算",
        details: {
          model: t.model,
          requestId: bill.requestId,
          upstreamQuota: bill.quota,
          exchangeRate: t.price_snapshot.exchangeRate,
        },
      });
      await db.query(
        "UPDATE poster_tasks SET state='succeeded',receipt=$2,settled_units=$3,message=NULL,updated_at=now() WHERE id=$1",
        [t.id, bill, bill.units],
      );
      await db.query(
        "INSERT INTO poster_events(task_id,state,details) VALUES($1,'succeeded',$2)",
        [t.id, { ...bill, visibleMark: true }],
      );
    });
  } finally {
    await lock.query("SELECT pg_advisory_unlock(7142311)");
    lock.release();
  }
}
