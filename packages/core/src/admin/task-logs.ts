import type { User } from "../auth";
import { pool } from "../db";
import { requireAdmin } from "./index";
export async function taskLogs(user: User, url: URL) {
  requireAdmin(user);
  const page = Math.max(
    1,
    Math.min(100000, parseInt(url.searchParams.get("page") || "1") || 1),
  );
  const { rows } = await pool().query(
    `SELECT t.id,u.name,t.state,t.provider,t.provider_task_id,t.last_error_code,t.message,t.created_at,t.updated_at,
 (SELECT jsonb_agg(e ORDER BY e.created_at DESC) FROM (SELECT state,created_at FROM task_events WHERE task_id=t.id ORDER BY created_at DESC LIMIT 12) e) AS events
 FROM generation_tasks t JOIN users u ON u.id=t.owner_id ORDER BY t.created_at DESC,t.id DESC LIMIT 30 OFFSET $1`,
    [(page - 1) * 30],
  );
  const {
    rows: [n],
  } = await pool().query("SELECT count(*)::int AS count FROM generation_tasks");
  return { tasks: rows, page, total: n.count };
}
