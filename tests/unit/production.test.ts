import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
const check = (env: Record<string, string>, code = "assertRuntime()") =>
  spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--input-type=module",
      "-e",
      `import {assertRuntime} from './packages/core/src/config.ts'; import {sessionHeader} from './packages/core/src/auth/index.ts'; ${code}`,
    ],
    { env: { ...process.env, ...env }, encoding: "utf8" },
  );
test("production requires HTTPS origin and real provider", () => {
  const env = {
    APP_ENV: "production",
    APP_ORIGIN: "https://gzycai.com",
    VIDEO_PROVIDER: "guanzhi-meta",
  };
  assert.equal(check(env).status, 0);
  for (const APP_ORIGIN of [
    "http://gzycai.com",
    "https://gzycai.com/path",
    "https://user:secret@gzycai.com",
    "https://localhost",
    "garbage",
  ])
    assert.notEqual(check({ ...env, APP_ORIGIN }).status, 0);
  assert.notEqual(check({ ...env, VIDEO_PROVIDER: "mock" }).status, 0);
  const result = check(
    env,
    'console.log(sessionHeader("admin","a".repeat(64))); console.log(sessionHeader("front"))',
  );
  assert.equal(result.status, 0);
  assert.equal((result.stdout.match(/; Secure/g) || []).length, 2);
  assert.match(result.stdout, /HttpOnly; SameSite=Lax/);
  assert.match(result.stdout, /Max-Age=0/);
});
