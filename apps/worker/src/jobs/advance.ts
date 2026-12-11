import { isDemo, demoImage } from "../../../../packages/core/src/demo";
import { settlePoints } from "../../../../packages/core/src/points";
import { pool } from "../../../../packages/core/src/db";
import { advanceOfficial } from "./official";
import { randomUUID, createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { transaction } from "../../../../packages/core/src/db";
import { storageRoot, root } from "../../../../packages/core/src/config";
const exec = promisify(execFile);
export async function advance(id: string) {
  const {
    rows: [route],
  } = await pool().query("SELECT provider FROM generation_tasks WHERE id=$1", [
    id,
  ]);
  if (["minimax-official", "guanzhi-meta"].includes(route?.provider))
    return advanceOfficial(id);
  if (route?.provider !== "mock") throw Error("UNKNOWN_PROVIDER");
  await transaction(async (db) => {
    const {
      rows: [t],
    } = await db.query(
      "SELECT * FROM generation_tasks WHERE id=$1 FOR UPDATE",
      [id],
    );
    if (
      !t ||
      ["succeeded", "failed", "cancelled", "save_failed"].includes(t.state)
    )
      return;
    const next: Record<string, string> = {
      accepted: "queued",
      queued: "running",
      running: "saving",
      saving: "succeeded",
    };
    const state = next[t.state];
    if (!state) throw new Error("Unknown task state");
    let output: string | null = null,
      bytes = 0,
      sha = "";
    if (state === "succeeded") {
      output = path.join("outputs", id + ".mp4");
      const out = path.join(storageRoot, output);
      await fs.mkdir(path.dirname(out), { recursive: true });
      // 确定性路径使中断重试不创建第二份成片。只处理随项目生成的无人物测试片。
      if (isDemo()) {
        const first = (
          await db.query(
            "SELECT a.storage_key,a.width,a.height FROM task_assets ta JOIN assets a ON a.id=ta.asset_id WHERE ta.task_id=$1 AND a.media_kind='image' ORDER BY a.created_at LIMIT 1",
            [id],
          )
        ).rows[0];
        const ratio =
          t.request.ratio === "adaptive"
            ? first
              ? `${first.width}:${first.height}`
              : "16:9"
            : t.request.ratio;
        const [rw, rh] = ratio.split(":").map(Number);
        const edge = t.request.resolution === "2K" ? 2048 : 768;
        const width = rw >= rh ? Math.round((edge * rw) / rh / 2) * 2 : edge;
        const height = rw >= rh ? edge : Math.round((edge * rh) / rw / 2) * 2;
        const frame = out + ".png";
        const rendered = await demoImage(
          {
            size: `${width}x${height}`,
            prompt: t.request.prompt,
            operation: t.request.mode,
          },
          first
            ? [await fs.readFile(path.join(storageRoot, first.storage_key))]
            : [],
        );
        await fs.writeFile(
          frame,
          Buffer.from(rendered.data.data[0].b64_json, "base64"),
        );
        await exec(process.env.FFMPEG_PATH || "ffmpeg", [
          "-y",
          "-loop",
          "1",
          "-i",
          frame,
          "-t",
          String(t.request.duration),
          "-vf",
          `fade=t=in:st=0:d=0.5,format=yuv420p`,
          "-r",
          "24",
          "-c:v",
          "libx264",
          "-preset",
          "ultrafast",
          "-pix_fmt",
          "yuv420p",
          "-metadata",
          "comment=DEMO_ONLY;NotAIGenerated",
          "-movflags",
          "+faststart",
          out,
        ]);
        await fs.unlink(frame);
      } else
        await exec(process.env.FFMPEG_PATH || "ffmpeg", [
          "-y",
          "-i",
          path.join(root, "tests/fixtures/mock-video.mp4"),
          "-c",
          "copy",
          "-metadata",
          `comment=MOCK_ONLY;NotAIGenerated;Task=${id};Provider=local-simulator`,
          "-movflags",
          "+faststart",
          out,
        ]);
      const buffer = await fs.readFile(out);
      bytes = buffer.length;
      sha = createHash("sha256").update(buffer).digest("hex");
      if (t.billing_snapshot) await settlePoints(db, t, null, true);
      else {
        const result = await db.query(
          "INSERT INTO usage_ledger(owner_id,task_id,event_type,units) VALUES($1,$2,'settle',$3) ON CONFLICT DO NOTHING RETURNING id",
          [t.owner_id, id, t.units],
        );
        if (result.rowCount)
          await db.query("UPDATE users SET reserved=reserved-$1 WHERE id=$2", [
            t.units,
            t.owner_id,
          ]);
      }
    }
    await db.query(
      "UPDATE generation_tasks SET state=$1,provider_task_id=COALESCE(provider_task_id,$2),output_key=COALESCE($3,output_key),output_bytes=CASE WHEN $4>0 THEN $4 ELSE output_bytes END,output_sha256=CASE WHEN $5<>'' THEN $5 ELSE output_sha256 END,updated_at=now() WHERE id=$6",
      [state, "mock-" + id, output, bytes, sha, id],
    );
    await db.query("INSERT INTO task_events(task_id,state) VALUES($1,$2)", [
      id,
      state,
    ]);
    if (state !== "succeeded")
      await db.query(
        "INSERT INTO outbox_events(id,task_id,available_at) VALUES($1,$2,now()+interval '2 seconds')",
        [randomUUID(), id],
      );
  });
}
