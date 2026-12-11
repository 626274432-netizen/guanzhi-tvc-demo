import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
const demoEnv = {
  ...process.env,
  TVC_DEMO: "1",
  TVC_ROOT: "/tmp/guanzhi-demo-unit/.local/demo-app",
  APP_ENV: "development",
  APP_ORIGIN: "http://127.0.0.1:3211",
  DATABASE_URL: "postgres://demo:demo@127.0.0.1:55432/tvc_demo",
  VIDEO_PROVIDER: "mock",
};
function run(code: string, extra: Record<string, string | undefined> = {}) {
  return spawnSync(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", code],
    { env: { ...demoEnv, ...extra }, encoding: "utf8" },
  );
}
test("demo refuses production origin, real database and real provider", () => {
  const code =
    "import {assertRuntime} from './packages/core/src/config.ts';assertRuntime()";
  assert.equal(run(code).status, 0);
  for (const patch of [
    { APP_ENV: "production" },
    { DATABASE_URL: "postgres://demo:demo@127.0.0.1/tvc_dev" },
    { VIDEO_PROVIDER: "guanzhi-meta" },
    { TVC_ROOT: process.cwd() },
    { APP_ORIGIN: "http://127.0.0.1:3210" },
  ])
    assert.notEqual(run(code, patch).status, 0);
});
test("demo image and prompt providers never call supplied network transport", () => {
  const result = run(`
 import assert from 'node:assert/strict';import sharp from 'sharp';
 import {requestImage} from './packages/core/src/posters/provider.ts';
 import {callText} from './packages/core/src/providers/text-model.ts';
 import {parseOptimizationResult} from './packages/core/src/prompt/schema.ts';
 import {sessionCookie} from './packages/core/src/auth/index.ts';
 const transport=()=>{throw Error('NETWORK MUST NOT BE USED')};
 const image=await requestImage({size:'864x1536',prompt:'演示',operation:'generate'},[],undefined,transport);
 const meta=await sharp(Buffer.from(image.data.data[0].b64_json,'base64')).metadata();assert.equal(meta.width,864);assert.equal(meta.height,1536);
 const text=await callText([{role:'user',content:JSON.stringify({original:'旅行杯广告',duration:15,references:[{label:'图片 1'}],lockedText:['观止云创']})}],4000,transport);
 const parsed=parseOptimizationResult(text.data.choices[0].message.content,'观止云创',{duration:15,ratio:'16:9',resolution:'768P',labels:['图片 1']});assert.ok(parsed.prompt.includes('观止云创'));
 assert.equal(sessionCookie('front'),'demo_tvc_session');assert.equal(sessionCookie('admin'),'demo_tvc_admin_session');
 `);
  assert.equal(result.status, 0, result.stderr);
});
test("demo process denies external fetch and raw TCP connections before sending", () => {
  const result = spawnSync(
    process.execPath,
    [
      "--require",
      path.resolve("scripts/demo-network-guard.cjs"),
      "--input-type=module",
      "-e",
      `import assert from 'node:assert/strict';import net from 'node:net';import tls from 'node:tls';await assert.rejects(fetch('https://example.com'),/DEMO_NETWORK_BLOCKED/);assert.throws(()=>net.connect(443,'1.1.1.1'),/DEMO_NETWORK_BLOCKED/);assert.throws(()=>tls.connect({host:'example.com',port:443}),/DEMO_NETWORK_BLOCKED/);`,
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
});
