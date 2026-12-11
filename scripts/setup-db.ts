import pg from "pg";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID, randomBytes } from "node:crypto";
import { root } from "../packages/core/src/config";
if (!process.env.DATABASE_URL)
  throw new Error("先执行 node scripts/bootstrap.mjs");
const url = new URL(process.env.DATABASE_URL);
const database = url.pathname.slice(1);
url.pathname = "/postgres";
const admin = new pg.Client({ connectionString: url.toString() });
await admin.connect();
const { rows } = await admin.query(
  "SELECT 1 FROM pg_database WHERE datname=$1",
  [database],
);
if (!rows.length) {
  if (!/^[a-z_]+$/.test(database)) throw new Error("Invalid database name");
  await admin.query(`CREATE DATABASE "${database}"`);
}
await admin.end();
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
await db.query("BEGIN");
try {
  await db.query("SELECT pg_advisory_xact_lock(7142301)");
  await db.query(
    "CREATE TABLE IF NOT EXISTS schema_migrations(version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
  );
  const directory = path.join(root, "database/migrations");
  for (const file of (await fs.readdir(directory))
    .filter((f) => /^\d+_.+\.sql$/.test(f))
    .sort()) {
    const version = file.split("_")[0];
    const applied = await db.query(
      "SELECT 1 FROM schema_migrations WHERE version=$1",
      [version],
    );
    if (!applied.rowCount) {
      await db.query(await fs.readFile(path.join(directory, file), "utf8"));
      await db.query("INSERT INTO schema_migrations(version) VALUES($1)", [
        version,
      ]);
    }
  }
  // 稳定所有者标记与访问码分离；重置访问码后重启不会复活旧码或新建管理员。
  const owner = await db.query("SELECT id FROM users WHERE is_owner");
  if (!owner.rowCount) {
    const prior = await db.query(
      "SELECT id FROM users WHERE role='admin' ORDER BY created_at LIMIT 1",
    );
    if (prior.rowCount)
      await db.query("UPDATE users SET is_owner=true WHERE id=$1", [
        prior.rows[0].id,
      ]);
    else {
      const id = randomUUID();
      await db.query(
        "INSERT INTO users(id,name,role,invite_hash,available,is_owner,real_generation_enabled) VALUES($1,'本地创作者','admin',$2,1000,true,true)",
        [id, createHash("sha256").update(randomBytes(32)).digest("hex")],
      );
      await db.query(
        "INSERT INTO credit_adjustments(id,owner_id,delta,available_after,reason,kind) VALUES($1,$2,1000,1000,'首次初始化额度','opening')",
        [randomUUID(), id],
      );
    }
  }
  await db.query("COMMIT");
} catch (e) {
  await db.query("ROLLBACK");
  throw e;
}
await db.end();
console.log("Database migration and owner ready.");
