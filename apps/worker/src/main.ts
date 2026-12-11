import { PgBoss } from "pg-boss";
import { pool, transaction } from "../../../packages/core/src/db";
import { assertRuntime } from "../../../packages/core/src/config";
import { advance } from "./jobs/advance";
import { advancePoster } from "../../../packages/core/src/posters/worker";
assertRuntime();
const boss = new PgBoss({
  connectionString: process.env.DATABASE_URL!,
  schema: "pgboss",
});
boss.on("error", (e) => console.error("Queue error:", e.name));
await boss.start();
await boss.createQueue("generation-advance", {
  retryLimit: 8,
  retryDelay: 2,
  retryBackoff: true,
  expireInSeconds: 300,
});
await boss.work<{ taskId: string }>(
  "generation-advance",
  { batchSize: 1, pollingIntervalSeconds: 1 },
  async (jobs) => {
    for (const job of jobs) await advance(job.data.taskId);
  },
);
let busy = false;
async function dispatch() {
  if (busy) return;
  busy = true;
  try {
    await pool().query(
      "INSERT INTO worker_health VALUES('main',now()) ON CONFLICT(id) DO UPDATE SET heartbeat_at=now()",
    );
    await transaction(async (db) => {
      const { rows } = await db.query(
        "SELECT * FROM outbox_events WHERE dispatched_at IS NULL AND available_at<=now() ORDER BY available_at LIMIT 20 FOR UPDATE SKIP LOCKED",
      );
      for (const row of rows) {
        await boss.send(
          "generation-advance",
          { taskId: row.task_id },
          { singletonKey: row.id },
        );
        await db.query(
          "UPDATE outbox_events SET dispatched_at=now() WHERE id=$1",
          [row.id],
        );
      }
    });
    // 队列最终失败可人工恢复；长时间无待派发事件的活动任务重新排队。
    await pool().query(
      "INSERT INTO outbox_events(id,task_id) SELECT gen_random_uuid(),t.id FROM generation_tasks t WHERE t.state IN ('accepted','submitting','queued','running','saving') AND t.updated_at<now()-interval '2 minutes' AND NOT EXISTS(SELECT 1 FROM outbox_events o WHERE o.task_id=t.id AND (o.dispatched_at IS NULL OR o.dispatched_at>now()-interval '2 minutes'))",
    );
  } catch (e) {
    console.error(
      "Dispatcher unavailable:",
      e instanceof Error ? e.name : "unknown",
    );
  } finally {
    busy = false;
  }
}
await dispatch();
const timer = setInterval(dispatch, 1000);
let posterBusy = false;
async function posterTick() {
  if (posterBusy) return;
  posterBusy = true;
  try {
    await advancePoster();
  } catch (e) {
    console.error(
      "Poster worker unavailable:",
      e instanceof Error ? e.name : "unknown",
    );
  } finally {
    posterBusy = false;
  }
}
const posterTimer = setInterval(posterTick, 2000);
void posterTick();
console.log("TVC worker ready; provider:", process.env.VIDEO_PROVIDER);
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  clearInterval(posterTimer);
  await boss.stop({ graceful: true, timeout: 15000 });
  await pool().query("DELETE FROM worker_health WHERE id='main'");
  await pool().end();
  process.exit(0);
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
