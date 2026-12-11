import test from "node:test";
import assert from "node:assert/strict";
import {
  MiniMaxOfficial,
  buildOfficialInput,
  ProviderError,
} from "../../packages/core/src/providers/minimax-official";
import { inputSchema } from "../../packages/core/src/generation/schema";
import {
  allowedOutputUrl,
  isPublicV4,
} from "../../packages/core/src/storage/official-output";
const input = inputSchema.parse({
  mode: "text",
  prompt: "纸船漂过水面",
  resolution: "768P",
  duration: 4,
  ratio: "16:9",
  count: 1,
  assets: [],
  rightsConfirmed: true,
  policyVersion: "2026-09-05.4",
});
test("官方请求只发送模型参数，默认打开 AIGC 水印", () => {
  const b = buildOfficialInput(input);
  assert.equal(b.aigc_watermark, true);
  assert.equal(b.model, "MiniMax-H3");
  assert.equal("rightsConfirmed" in b, false);
  const frames = inputSchema.parse({
    ...input,
    mode: "frames",
    ratio: "adaptive",
    assets: [
      { assetId: "2e7ba3ef-7286-47b8-a33b-d3a048fa9fbe", role: "first_frame" },
    ],
  });
  assert.throws(() => buildOfficialInput(frames, []));
  const withImage = buildOfficialInput(frames, [
    { role: "first_frame", dataUrl: "data:image/png;base64,YQ==" },
  ]);
  assert.equal(withImage.content.length, 2);
});
test("说明版本更新后已受理任务仍可生成，新提交必须同意当前说明", () => {
  const accepted = {
    ...input,
    policyVersion: "2026-09-05.2",
  } as unknown as typeof input;
  assert.throws(() => inputSchema.parse(accepted));
  assert.equal(buildOfficialInput(accepted).duration, input.duration);
  assert.throws(() =>
    buildOfficialInput({
      ...accepted,
      rightsConfirmed: false,
    } as unknown as typeof input),
  );
  assert.throws(() =>
    buildOfficialInput({
      ...input,
      policyVersion: "unknown",
    } as unknown as typeof input),
  );
});
test("官方创建与查询使用固定域名，密钥只在 Authorization，拒绝重定向", async () => {
  let count = 0;
  const transport = (async (url: any, init: any) => {
    count++;
    assert.ok(String(url).startsWith("https://api.minimax.cn/v2/"));
    assert.equal(init.headers.Authorization, "Bearer test-key");
    assert.equal(init.redirect, "error");
    return Response.json(
      count === 1
        ? { task_id: "123" }
        : {
            task: {
              id: "123",
              model: "MiniMax-H3",
              status: "succeeded",
              content: { url: "https://cdn.hailuoai.com/x.mp4" },
              usage: { output_seconds: 4 },
            },
          },
    );
  }) as typeof fetch;
  const p = new MiniMaxOfficial("test-key", transport);
  assert.equal(await p.submit(input), "123");
  assert.equal((await p.query("123")).status, "succeeded");
  assert.equal(count, 2);
});
test("创建超时或不明响应不自动重试，明确拒绝可安全退回额度", async () => {
  for (const outcome of [
    "network",
    "malformed",
    "500",
    "401",
    "402",
    "422",
    "429",
  ]) {
    let calls = 0;
    const p = new MiniMaxOfficial("test-key", (async () => {
      calls++;
      if (outcome === "network") throw Error("sensitive payload");
      if (outcome === "malformed") return Response.json({});
      return new Response("sensitive upstream detail", {
        status: Number(outcome),
      });
    }) as typeof fetch);
    await assert.rejects(
      p.submit(input),
      (e: any) =>
        e instanceof ProviderError &&
        e.uncertain === ["network", "malformed", "500"].includes(outcome) &&
        !e.message.includes("sensitive"),
    );
    assert.equal(calls, 1);
  }
});
test("下载限制官方 CDN、HTTPS、公网地址，阻止伪域名与私网", () => {
  assert.ok(allowedOutputUrl("https://cdn.hailuoai.com/a.mp4?token=x"));
  assert.ok(
    allowedOutputUrl(
      "https://algeng-video-infer.oss-cn-shanghai.aliyuncs.com/result.mp4",
    ),
  );
  assert.throws(() =>
    allowedOutputUrl(
      "https://unrelated-bucket.oss-cn-shanghai.aliyuncs.com/result.mp4",
    ),
  );
  for (const url of [
    "http://cdn.hailuoai.com/a",
    "https://cdn.hailuoai.com.evil.test/a",
    "https://127.0.0.1/a",
    "https://x:pass@cdn.hailuoai.com/a",
  ])
    assert.throws(() => allowedOutputUrl(url));
  for (const ip of [
    "127.0.0.1",
    "10.0.0.1",
    "172.16.0.3",
    "192.168.0.4",
    "169.254.169.254",
    "100.64.0.1",
  ])
    assert.equal(isPublicV4(ip), false);
  assert.equal(isPublicV4("8.8.8.8"), true);
});

test("排队响应允许暂无成片和用量，任务编号不匹配则拒绝", async () => {
  const queued = new MiniMaxOfficial("test-key", (async () =>
    Response.json({
      task: { id: "123", status: "queued", content: null, usage: null },
    })) as typeof fetch);
  assert.equal((await queued.query("123")).status, "queued");
  await assert.rejects(queued.query("456"));
});
