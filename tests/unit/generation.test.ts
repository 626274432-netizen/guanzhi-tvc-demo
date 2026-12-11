import test from "node:test";
import assert from "node:assert/strict";
import { inputSchema } from "../../packages/core/src/generation/schema";
import { fingerprint } from "../../packages/core/src/generation";
import { assertRuntime } from "../../packages/core/src/config";
const valid = {
  mode: "text",
  prompt: "光线穿过窗户",
  resolution: "768P",
  duration: 4,
  ratio: "16:9",
  count: 1,
  assets: [],
  rightsConfirmed: true,
  policyVersion: "2026-09-05.4",
};
test("文字模式只允许明确比例且必须确认权属", () => {
  assert.ok(inputSchema.safeParse(valid).success);
  for (const b of [
    { ...valid, ratio: "adaptive" },
    { ...valid, rightsConfirmed: false },
    { ...valid, duration: 3 },
    { ...valid, count: 4 },
    { ...valid, policyVersion: "old" },
    { ...valid, apiKey: "secret" },
    { ...valid, prompt: " " },
  ])
    assert.equal(inputSchema.safeParse(b).success, false);
});
test("首尾帧不能缺图、重复帧或指定自定义比例", () => {
  const frames = {
    ...valid,
    mode: "frames",
    ratio: "adaptive",
    assets: [
      { assetId: "2e7ba3ef-7286-47b8-a33b-d3a048fa9fbe", role: "first_frame" },
    ],
  };
  assert.ok(inputSchema.safeParse(frames).success);
  for (const b of [
    { ...frames, assets: [] },
    { ...frames, ratio: "16:9" },
    { ...frames, assets: [...frames.assets, ...frames.assets] },
  ])
    assert.equal(inputSchema.safeParse(b).success, false);
});
test("请求摘要不依赖首尾帧数组顺序", () => {
  const a = inputSchema.parse({
    ...valid,
    mode: "frames",
    ratio: "adaptive",
    assets: [
      { assetId: "2e7ba3ef-7286-47b8-a33b-d3a048fa9fbe", role: "first_frame" },
      { assetId: "827854c4-c995-4bd3-898f-75e35b87f2b2", role: "last_frame" },
    ],
  });
  assert.equal(
    fingerprint(a),
    fingerprint({ ...a, assets: [...a.assets].reverse() }),
  );
});
test("服务端阻止非官方渠道和公开运行模式", () => {
  const old = process.env.VIDEO_PROVIDER,
    env = process.env.APP_ENV;
  try {
    process.env.VIDEO_PROVIDER = "gateway";
    assert.throws(assertRuntime);
    process.env.VIDEO_PROVIDER = "mock";
    process.env.APP_ENV = "production";
    assert.throws(assertRuntime);
  } finally {
    process.env.VIDEO_PROVIDER = old;
    process.env.APP_ENV = env;
  }
});
