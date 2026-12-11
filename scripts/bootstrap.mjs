import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
export const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
export function bootDatabase() {
  const local = path.join(root, ".local");
  fs.mkdirSync(local, { recursive: true, mode: 0o700 });
  fs.chmodSync(local, 0o700);
  const envPath = path.join(root, ".env.local");
  if (!fs.existsSync(envPath)) {
    const password = randomBytes(24).toString("hex");
    const env = {
      APP_ENV: "development",
      APP_ORIGIN: "http://127.0.0.1:3210",
      VIDEO_PROVIDER: "mock",
      DATABASE_URL: `postgresql://tvc_admin:${password}@127.0.0.1:55432/tvc_dev`,
      FFMPEG_PATH: "/opt/homebrew/bin/ffmpeg",
      NEXT_TELEMETRY_DISABLED: "1",
    };
    fs.writeFileSync(
      envPath,
      Object.entries(env)
        .map(([k, v]) => `${k}=${v}`)
        .join("\n") + "\n",
      { mode: 0o600 },
    );
    fs.writeFileSync(path.join(local, "postgres.password"), password, {
      mode: 0o600,
    });

  }
  process.loadEnvFile(envPath);
  process.env.TVC_ROOT = root;
  const candidates = [
    process.env.PG_BIN,
    "/opt/homebrew/opt/postgresql@17/bin",
    "/opt/homebrew/Cellar/postgresql@17/17.11/bin",
  ].filter(Boolean);
  const bin = candidates.find((p) => fs.existsSync(path.join(p, "pg_ctl")));
  if (!bin) throw new Error("缺少 PostgreSQL 17，请配置 PG_BIN。");
  const data = path.join(local, "postgres");
  if (!fs.existsSync(path.join(data, "PG_VERSION")))
    execFileSync(
      path.join(bin, "initdb"),
      [
        "-L",
        path.resolve(fs.realpathSync(bin), "../share/postgresql"),
        "-D",
        data,
        "-U",
        "tvc_admin",
        "--encoding=UTF8",
        "--locale=C",
        "--auth-host=scram-sha-256",
        "--auth-local=trust",
        "--pwfile=" + path.join(local, "postgres.password"),
      ],
      { stdio: "pipe" },
    );
  let running = true;
  try {
    execFileSync(path.join(bin, "pg_ctl"), ["-D", data, "status"], {
      stdio: "pipe",
    });
  } catch {
    running = false;
  }
  if (!running)
    execFileSync(
      path.join(bin, "pg_ctl"),
      [
        "-D",
        data,
        "-l",
        path.join(local, "postgres.log"),
        "-o",
        `-p 55432 -h 127.0.0.1 -k ${local}`,
        "start",
      ],
      { stdio: "pipe" },
    );
  return { bin, data };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  bootDatabase();
  console.log(
    "Local PostgreSQL ready. Credentials saved privately, not printed.",
  );
}
