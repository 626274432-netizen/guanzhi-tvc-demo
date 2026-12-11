import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { parseEnv } from "node:util";
import { execFileSync, spawn } from "node:child_process";
import net from "node:net";
import pg from "pg";
import { bootDatabase } from "./bootstrap.mjs";
const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dest = path.join(source, ".local/demo-app");
const occupied = await new Promise((resolve) => {
  const s = net.connect(3211, "127.0.0.1");
  s.once("connect", () => {
    s.destroy();
    resolve(true);
  });
  s.once("error", () => resolve(false));
});
if (occupied) {
  console.log(
    "3211 已在使用。已有演示版请打开 http://127.0.0.1:3211；本次未覆盖运行文件。",
  );
  process.exit(1);
}
const main = parseEnv(fs.readFileSync(path.join(source, ".env.local"), "utf8"));
const sourceDB = new URL(main.DATABASE_URL);
if (!["localhost", "127.0.0.1"].includes(sourceDB.hostname))
  throw Error("仅允许使用本机 PostgreSQL");
fs.mkdirSync(dest, { recursive: true, mode: 0o700 });
// Explicit source allowlist: never copy private configuration, production data or logs.
const entries = [
  "apps",
  "packages",
  "database",
  "skills",
  "tests/fixtures",
  "scripts",
  "public",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
];
for (const entry of entries) {
  const from = path.join(source, entry);
  if (!fs.existsSync(from)) continue;
  // Only these disposable source copies are replaced. Demo .local storage,
  // configuration and PostgreSQL records remain in place.
  fs.rmSync(path.join(dest, entry), { recursive: true, force: true });
  fs.cpSync(from, path.join(dest, entry), {
    recursive: true,
    force: true,
    filter: (p) =>
      !p
        .split(path.sep)
        .some((x) =>
          [".next", "node_modules", ".env.local", ".local"].includes(x),
        ) || p === from,
  });
}
const deps = path.join(dest, "node_modules");
if (!fs.existsSync(deps))
  fs.symlinkSync(path.join(source, "node_modules"), deps, "dir");
const configPath = path.join(dest, ".env.local");
const previous = fs.existsSync(configPath)
  ? parseEnv(fs.readFileSync(configPath, "utf8"))
  : {};
const password = previous.DATABASE_URL
  ? new URL(previous.DATABASE_URL).password
  : randomBytes(24).toString("hex");
const adminURL = new URL(sourceDB);
adminURL.pathname = "/postgres";
let admin = new pg.Client({ connectionString: adminURL.toString() });
try {
  await admin.connect();
} catch (error) {
  if (error.code !== "ECONNREFUSED" || sourceDB.port !== "55432") throw error;
  bootDatabase();
  admin = new pg.Client({ connectionString: adminURL.toString() });
  await admin.connect();
}
try {
  const exists = await admin.query(
    "SELECT 1 FROM pg_roles WHERE rolname='tvc_demo_login'",
  );
  if (!exists.rowCount)
    await admin.query(
      `CREATE ROLE tvc_demo_login LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE`,
    );
  const db = await admin.query(
    "SELECT pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname='tvc_demo'",
  );
  if (!db.rowCount)
    await admin.query("CREATE DATABASE tvc_demo OWNER tvc_demo_login");
  else if (db.rows[0].owner !== "tvc_demo_login")
    throw Error("同名数据库不属于演示版，停止以保护现有数据");
} finally {
  await admin.end();
}
const db = new URL(sourceDB);
db.username = "tvc_demo_login";
db.password = password;
db.pathname = "/tvc_demo";
const cfg = {
  TVC_DEMO: "1",
  TVC_ROOT: dest,
  APP_ENV: "development",
  APP_ORIGIN: "http://127.0.0.1:3211",
  VIDEO_PROVIDER: "mock",
  DATABASE_URL: db.toString(),
  FFMPEG_PATH: main.FFMPEG_PATH || "/opt/homebrew/bin/ffmpeg",
  NEXT_TELEMETRY_DISABLED: "1",
};
fs.writeFileSync(
  configPath,
  Object.entries(cfg)
    .map(([k, v]) => k + "=" + JSON.stringify(v))
    .join("\n") + "\n",
  { mode: 0o600 },
);
// Deliberately do not inherit API keys, proxy credentials, SMTP settings or production env.
const env = Object.fromEntries(
  ["PATH", "HOME", "TMPDIR", "LANG", "SHELL"]
    .filter((k) => process.env[k])
    .map((k) => [k, process.env[k]]),
);
Object.assign(env, cfg, {
  NODE_OPTIONS:
    "--require=" +
    JSON.stringify(path.join(dest, "scripts/demo-network-guard.cjs")),
});
for (const script of ["scripts/setup-db.ts", "scripts/seed-demo.ts"]) {
  execFileSync(process.execPath, ["--import", "tsx", script], {
    cwd: dest,
    env,
    stdio: "inherit",
  });
}
const children = [
  spawn(process.execPath, ["--import", "tsx", "apps/worker/src/main.ts"], {
    cwd: dest,
    env,
    stdio: "inherit",
  }),
  spawn(
    process.execPath,
    [
      path.join(source, "node_modules/next/dist/bin/next"),
      "dev",
      "--webpack",
      "--hostname",
      "127.0.0.1",
      "--port",
      "3211",
    ],
    { cwd: path.join(dest, "apps/web"), env, stdio: "inherit" },
  ),
];
console.log(
  "\n完整交互演示：http://127.0.0.1:3211\n用户：demo_creator / Demo12345\n后台：demo_admin / Demo12345\n仅本机演示，不调用收费模型、不发真实邮件、不实际收款。\n",
);
let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  for (const c of children) c.kill("SIGTERM");
  setTimeout(() => process.exit(0), 17000).unref();
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
for (const c of children) c.on("exit", stop);
