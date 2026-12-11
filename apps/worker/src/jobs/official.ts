import { MiniMaxMeta } from "../../../../packages/core/src/providers/minimax-meta";
import {
  shouldRemoveVisible,
  logWatermark,
} from "../../../../packages/core/src/watermark";
import { requireImplicitMark } from "../../../../packages/core/src/watermark/verify-output";
import {
  releasePoints,
  settlePoints,
} from "../../../../packages/core/src/points";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { pool, transaction } from "../../../../packages/core/src/db";
import { root } from "../../../../packages/core/src/config";
import {
  MiniMaxOfficial,
  ProviderError,
  providerMessages,
  ResolvedImage,
} from "../../../../packages/core/src/providers/minimax-official";
import { describeSaveFailure, type SaveStage } from "./save-errors";
import { saveOfficialOutput } from "../../../../packages/core/src/storage/official-output";
import { readPrivateFile } from "../../../../packages/core/src/storage";
import type { PoolClient } from "pg";
async function event(
  db: PoolClient,
  id: string,
  state: string,
  message: string | null = null,
) {
  await db.query(
    "UPDATE generation_tasks SET state=$1,message=$2,updated_at=now() WHERE id=$3",
    [state, message, id],
  );
  await db.query("INSERT INTO task_events(task_id,state) VALUES($1,$2)", [
    id,
    state,
  ]);
}
async function schedule(db: PoolClient, id: string, seconds = 10) {
  await db.query(
    "INSERT INTO outbox_events(id,task_id,available_at) VALUES($1,$2,now()+($3::text||' seconds')::interval)",
    [randomUUID(), id, seconds],
  );
}
async function release(id: string, message: string, code: string) {
  await transaction(async (db) => {
    const {
      rows: [t],
    } = await db.query(
      "SELECT * FROM generation_tasks WHERE id=$1 FOR UPDATE",
      [id],
    );
    if (!t || ["succeeded", "failed", "cancelled"].includes(t.state)) return;
    if (t.billing_snapshot) await releasePoints(db, t);
    else {
      const { rowCount } = await db.query(
        "INSERT INTO usage_ledger(owner_id,task_id,event_type,units) VALUES($1,$2,'release',$3) ON CONFLICT DO NOTHING RETURNING id",
        [t.owner_id, id, t.units],
      );
      if (rowCount)
        await db.query(
          "UPDATE users SET available=available+$1,reserved=reserved-$1 WHERE id=$2",
          [t.units, t.owner_id],
        );
    }
    await db.query(
      "UPDATE generation_tasks SET last_error_code=$1 WHERE id=$2",
      [code, id],
    );
    await event(db, id, "failed", message);
  });
}
async function unknown(id: string) {
  await transaction(async (db) => {
    await db.query("SELECT id FROM generation_tasks WHERE id=$1 FOR UPDATE", [
      id,
    ]);
    await event(
      db,
      id,
      "submission_unknown",
      providerMessages.SUBMISSION_UNKNOWN,
    );
  });
}
export async function advanceOfficial(
  id: string,
  dependencies?: {
    provider: Pick<MiniMaxOfficial, "submit" | "query">;
    saveOutput: typeof saveOfficialOutput;
  },
) {
  const lock = await pool().connect();
  let locked = false;
  try {
    const {
      rows: [l],
    } = await lock.query(
      "SELECT pg_try_advisory_lock(hashtext($1)) AS acquired",
      [id],
    );
    if (!l.acquired) return;
    locked = true;
    let {
      rows: [t],
    } = await lock.query("SELECT * FROM generation_tasks WHERE id=$1", [id]);
    if (
      !t ||
      ["succeeded", "failed", "cancelled", "save_failed"].includes(t.state)
    )
      return;
    const provider =
      dependencies?.provider ||
      (t.provider === "guanzhi-meta"
        ? new MiniMaxMeta(
            undefined,
            t.billing_snapshot
              ? {
                  inputSeconds: t.billing_snapshot.inputSeconds,
                  imageCount: t.billing_snapshot.imageCount,
                }
              : undefined,
            t.billing_snapshot?.billingMode !== "counts",
          )
        : new MiniMaxOfficial(process.env.MINIMAX_API_KEY || ""));
    const receipt = path.join(
      root,
      ".local",
      "provider-receipts",
      id + ".json",
    );
    if (
      ["submitting", "submission_unknown"].includes(t.state) &&
      !t.provider_task_id
    ) {
      try {
        const r = JSON.parse(await fs.readFile(receipt, "utf8"));
        if (!/^[A-Za-z0-9_-]{1,100}$/.test(r.taskId)) throw Error();
        await lock.query(
          "UPDATE generation_tasks SET provider_task_id=$1,state='queued',updated_at=now() WHERE id=$2",
          [r.taskId, id],
        );
        t = { ...t, state: "queued", provider_task_id: r.taskId };
      } catch {
        await unknown(id);
        return;
      }
    }
    if (t.state === "accepted") {
      let images: ResolvedImage[] = [];
      try {
        for (const asset of t.request.assets) {
          const {
            rows: [a],
          } = await lock.query(
            "SELECT storage_key,mime FROM assets WHERE id=$1 AND owner_id=$2",
            [asset.assetId, t.owner_id],
          );
          if (!a) throw Error();
          images.push({
            role: asset.role,
            dataUrl:
              `data:${a.mime === "audio/mpeg" ? "audio/mp3" : a.mime};base64,` +
              (await readPrivateFile(a.storage_key)).toString("base64"),
          });
        }
      } catch {
        await release(
          id,
          "无法读取任务素材，已退回内部额度。",
          "INVALID_LOCAL_ASSET",
        );
        return;
      }
      const claimed = await transaction(async (db) => {
        const {
          rows: [fresh],
        } = await db.query(
          "SELECT state FROM generation_tasks WHERE id=$1 FOR UPDATE",
          [id],
        );
        if (fresh.state !== "accepted") return false;
        await event(
          db,
          id,
          "submitting",
          "正在提交视频通道，提交后不能本地取消。",
        );
        return true;
      });
      if (!claimed) return;
      let upstream: string;
      try {
        upstream = await provider.submit(
          t.request,
          images,
          t.watermark_snapshot,
        );
      } catch (e) {
        if (e instanceof ProviderError && !e.uncertain)
          await release(
            id,
            (providerMessages[e.code] || "上游未受理任务，请检查配置后重试。") +
              " 已退回内部额度。",
            e.code,
          );
        else await unknown(id);
        return;
      }
      // 先持久化受理回执；进程在数据库更新前中断时可恢复原 task_id，绝不重发 POST。
      try {
        await fs.mkdir(path.dirname(receipt), { recursive: true, mode: 0o700 });
        const tmp = receipt + ".tmp";
        await fs.writeFile(tmp, JSON.stringify({ taskId: upstream }), {
          mode: 0o600,
        });
        await fs.rename(tmp, receipt);
      } catch {
        /* 即使回执磁盘失败仍尝试把 task_id 写入数据库。 */
      }
      await transaction(async (db) => {
        await db.query(
          "UPDATE generation_tasks SET provider_task_id=$1 WHERE id=$2",
          [upstream, id],
        );
        await event(db, id, "queued", "MiniMax 已受理，正在排队。");
        await schedule(db, id);
      });
      return;
    }
    if (["queued", "running"].includes(t.state)) {
      let result;
      try {
        result = await provider.query(t.provider_task_id);
      } catch (e) {
        await transaction(async (db) => {
          await db.query(
            "UPDATE generation_tasks SET query_attempts=query_attempts+1,last_error_code=$1,message=$2,updated_at=now() WHERE id=$3",
            [
              e instanceof ProviderError ? e.code : "QUERY_UNAVAILABLE",
              e instanceof ProviderError && e.code === "RELAY_USAGE_PENDING"
                ? providerMessages.RELAY_USAGE_PENDING
                : "暂时无法查询视频通道结果，保留原任务并稍后继续查询。",
              id,
            ],
          );
          await schedule(db, id, 30);
        });
        return;
      }
      if (["failed", "cancelled"].includes(result.status)) {
        await release(
          id,
          "上游任务未完成，已退回网站内部额度。上游费用以账户账单为准。",
          "PROVIDER_" + result.status.toUpperCase(),
        );
        return;
      }
      await transaction(async (db) => {
        await db.query(
          "UPDATE generation_tasks SET official_usage=$1,provider_output_url=$2,last_error_code=NULL WHERE id=$3",
          [result.usage || null, result.content?.url || null, id],
        );
        await event(
          db,
          id,
          result.status === "succeeded" ? "saving" : result.status,
          result.status === "succeeded"
            ? "视频已生成，正在保存到本机。"
            : result.status === "running"
              ? "MiniMax 正在生成视频。"
              : "MiniMax 排队中。",
        );
        await schedule(db, id, result.status === "succeeded" ? 1 : 10);
      });
      return;
    }
    if (t.state === "saving") {
      let stage: SaveStage = "query";
      try {
        // 每次保存前刷新短期下载地址；保存重试不会重新生成。
        const result = await provider.query(t.provider_task_id);
        if (result.status !== "succeeded" || !result.content?.url)
          throw Error("OUTPUT_NOT_READY");
        stage = "download";
        const output = await (dependencies?.saveOutput || saveOfficialOutput)(
          id,
          result.content.url,
        );
        stage = "validation";
        if (shouldRemoveVisible(t.watermark_snapshot))
          await requireImplicitMark(output.key);
        stage = "settlement";
        await transaction(async (db) => {
          const {
            rows: [fresh],
          } = await db.query(
            "SELECT * FROM generation_tasks WHERE id=$1 FOR UPDATE",
            [id],
          );
          if (fresh.state === "succeeded") return;
          if (shouldRemoveVisible(fresh.watermark_snapshot)) {
            const {
              rows: [owner],
            } = await db.query("SELECT id,name FROM users WHERE id=$1", [
              fresh.owner_id,
            ]);
            await logWatermark(
              db,
              owner,
              "output_saved",
              {
                ...fresh.watermark_snapshot,
                sha256: output.sha,
                providerTaskId: fresh.provider_task_id,
                implicitMarkVerified: true,
              },
              id,
            );
          }
          if (fresh.billing_snapshot)
            await settlePoints(db, fresh, result.usage || t.official_usage);
          else {
            const { rowCount } = await db.query(
              "INSERT INTO usage_ledger(owner_id,task_id,event_type,units) VALUES($1,$2,'settle',$3) ON CONFLICT DO NOTHING RETURNING id",
              [fresh.owner_id, id, fresh.units],
            );
            if (rowCount)
              await db.query(
                "UPDATE users SET reserved=reserved-$1 WHERE id=$2",
                [fresh.units, fresh.owner_id],
              );
          }
          await db.query(
            "UPDATE generation_tasks SET output_key=$1,output_bytes=$2,output_sha256=$3,official_usage=$4,provider_output_url=NULL,last_error_code=NULL WHERE id=$5",
            [output.key, output.bytes, output.sha, result.usage || null, id],
          );
          await event(
            db,
            id,
            "succeeded",
            shouldRemoveVisible(fresh.watermark_snapshot)
              ? "已保存未添加显式水印的成片，隐式标识已检查；公开发布请主动标识 AI 生成。"
              : "MiniMax 视频已保存，保留上游生成标识。",
          );
        });
      } catch (e) {
        const failure = describeSaveFailure(stage, e);
        console.error("Official output save failed", {
          taskId: id,
          stage,
          code: failure.code,
        });
        await transaction(async (db) => {
          const {
            rows: [fresh],
          } = await db.query(
            "SELECT save_attempts,state FROM generation_tasks WHERE id=$1 FOR UPDATE",
            [id],
          );
          if (fresh.state === "succeeded") return;
          const attempts = fresh.save_attempts + 1;
          await db.query(
            "UPDATE generation_tasks SET save_attempts=$1,last_error_code=$2 WHERE id=$3",
            [attempts, failure.code, id],
          );
          await event(
            db,
            id,
            attempts >= 6 ? "save_failed" : "saving",
            attempts >= 6
              ? failure.message + " 请点击“重试保存”，不会重新生成或重复结算。"
              : failure.message + " 稍后自动重试，不会重新生成。",
          );
          if (attempts < 6) await schedule(db, id, 30);
        });
      }
    }
  } finally {
    if (locked)
      await lock
        .query("SELECT pg_advisory_unlock(hashtext($1))", [id])
        .catch(() => {});
    lock.release();
  }
}
