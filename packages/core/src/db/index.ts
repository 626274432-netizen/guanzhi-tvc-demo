import pg from "pg";
import "../config";
const globalDb = globalThis as unknown as { tvcPool?: pg.Pool };
export function pool() {
  if (!globalDb.tvcPool) {
    if (!process.env.DATABASE_URL) throw new Error("数据库尚未配置");
    globalDb.tvcPool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      max: 6,
    });
  }
  return globalDb.tvcPool;
}
export async function transaction<T>(
  fn: (db: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const db = await pool().connect();
  try {
    await db.query("BEGIN");
    const value = await fn(db);
    await db.query("COMMIT");
    return value;
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  } finally {
    db.release();
  }
}
