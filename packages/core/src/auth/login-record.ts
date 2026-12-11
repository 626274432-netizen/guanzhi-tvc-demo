import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
export async function recordUserLogin(
  db: PoolClient,
  id: string,
  username: string,
  method: "register" | "password",
) {
  await db.query(
    "INSERT INTO user_login_events(id,user_id,username,method) VALUES($1,$2,$3,$4)",
    [randomUUID(), id, username, method],
  );
  await db.query("UPDATE users SET last_login_at=now() WHERE id=$1", [id]);
}
