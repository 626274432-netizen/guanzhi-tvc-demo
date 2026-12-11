import { spawn, execFileSync } from "node:child_process";
import path from "node:path";
import { bootDatabase, root } from "./bootstrap.mjs";
const pg = bootDatabase();
execFileSync(
  path.join(root, "node_modules/.bin/tsx"),
  ["--env-file=.env.local", "scripts/setup-db.ts"],
  { cwd: root, stdio: "inherit" },
);
execFileSync(
  path.join(root, "node_modules/.bin/tsx"),
  ["--env-file=.env.local", "scripts/setup-admin-password.ts"],
  { cwd: root, stdio: "inherit" },
);
const children = [
  spawn(
    process.execPath,
    ["--import", "tsx", "--env-file=.env.local", "apps/worker/src/main.ts"],
    { cwd: root, stdio: "inherit", env: process.env },
  ),
  spawn("npm", ["run", "dev:web"], {
    cwd: root,
    stdio: "inherit",
    env: process.env,
  }),
];
console.log(
  "工作台：http://127.0.0.1:3210\n超级管理员登录资料保存在 .local/超级管理员登录资料.md。按 Control+C 停止应用。",
);
let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  for (const p of children) p.kill("SIGTERM");
  setTimeout(() => process.exit(0), 17000).unref();
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
for (const p of children)
  p.on("exit", () => {
    if (!stopping) stop();
  });
