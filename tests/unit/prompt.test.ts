import test from "node:test";
import assert from "node:assert/strict";
import {
  parseOptimizationResult,
  platformCost,
  optimizationSchema,
} from "../../packages/core/src/prompt/schema";
const valid = {
  goal: "山岚茶广告",
  visual: "保持白瓷杯",
  references: [],
  shots: [{ start: 0, end: 4, description: "茶杯特写，镜头缓缓推进。" }],
  sound: "无对白和字幕",
  constraints: "保持杯形",
  changes: ["明确动作"],
  warnings: [],
};
const context = { duration: 4, ratio: "16:9", resolution: "768P", labels: [] };
const parse = (v: unknown, lock = "") =>
  parseOptimizationResult(JSON.stringify(v), lock, context);
test("优化只接受完整结构和原样锁定文案", () => {
  assert.ok(parse(valid, "山岚茶").prompt.includes("山岚茶"));
  assert.throws(() => parse(valid, "山岚茶·春日限定"));
  assert.throws(() => parse({ ...valid, visual: "长".repeat(2001) }));
  assert.throws(() => parse({ ...valid, warnings: "无" }));
});
test("剥离完整思考块但拒绝泄露或截断结果", () => {
  assert.deepEqual(
    parseOptimizationResult(
      "<think>internal</think>```json\n" + JSON.stringify(valid) + "\n```",
      "",
      context,
    ),
    parse(valid),
  );
  assert.throws(() =>
    parseOptimizationResult(
      "<think>unfinished" + JSON.stringify(valid),
      "",
      context,
    ),
  );
  assert.throws(() => parse({ ...valid, goal: "<think>unfinished" }));
});
test("服务端强制时间连续、总长一致和真实素材标签", () => {
  assert.throws(() =>
    parse({ ...valid, shots: [{ start: 1, end: 4, description: "推进" }] }),
  );
  assert.throws(() =>
    parse({ ...valid, shots: [{ start: 0, end: 2, description: "推进" }] }),
  );
  assert.throws(() =>
    parse({
      ...valid,
      shots: [
        { start: 0, end: 3, description: "推进" },
        { start: 2, end: 4, description: "定格" },
      ],
    }),
  );
  assert.throws(() =>
    parse({ ...valid, references: [{ label: "图片 1", purpose: "产品" }] }),
  );
  const v = { ...valid, references: [{ label: "首帧", purpose: "保持产品" }] };
  assert.ok(
    parseOptimizationResult(JSON.stringify(v), "", {
      ...context,
      ratio: "adaptive",
      labels: ["首帧"],
    }).prompt.includes("比例跟随图片"),
  );
});
test("平台成本使用实际 tokens 和缓存折扣，缺失用量不冒充零", () => {
  assert.equal(
    platformCost({ prompt_tokens: 1000000, completion_tokens: 1000000 }),
    10.5,
  );
  assert.equal(
    platformCost({
      prompt_tokens: 1000000,
      completion_tokens: 0,
      prompt_tokens_details: { cached_tokens: 1000000 },
    }),
    0.42,
  );
  assert.equal(
    platformCost({ prompt_tokens: 1000, completion_tokens: 500 }),
    0.0063,
  );
  assert.equal(platformCost({ prompt_tokens: 0, completion_tokens: 0 }), 0);
  for (const usage of [
    null,
    {},
    { prompt_tokens: -1, completion_tokens: 1 },
    {
      prompt_tokens: 1,
      completion_tokens: 1,
      prompt_tokens_details: { cached_tokens: 2 },
    },
  ])
    assert.equal(platformCost(usage), null);
});
test("文字优化允许未勾选视频权属，但拒绝非法素材、模式混用和过长要求", () => {
  const input = {
    mode: "text",
    prompt: "茶杯广告",
    resolution: "768P",
    duration: 4,
    ratio: "16:9",
    count: 1,
    assets: [],
    rightsConfirmed: true,
    policyVersion: "2026-09-05.4",
  };
  assert.ok(optimizationSchema.safeParse({ input }).success);
  assert.ok(
    optimizationSchema.safeParse({
      input: { ...input, rightsConfirmed: false },
    }).success,
  );
  for (const body of [
    { input: { ...input, duration: 16 } },
    { input: { ...input, mode: "reference" } },
    { input, direction: "长".repeat(501) },
    { input, model: "fake" },
  ])
    assert.equal(optimizationSchema.safeParse(body).success, false);
});

test("H3 prompt input accepts 7000 characters and rejects 7001 for video and optimization", async () => {
  const { inputSchema } =
    await import("../../packages/core/src/generation/schema");
  const input = {
    mode: "text",
    prompt: "镜".repeat(7000),
    resolution: "768P",
    duration: 4,
    ratio: "16:9",
    count: 1,
    assets: [],
    rightsConfirmed: true,
    policyVersion: "2026-09-05.4",
  };
  assert.ok(inputSchema.safeParse(input).success);
  assert.ok(optimizationSchema.safeParse({ input }).success);
  assert.equal(
    inputSchema.safeParse({ ...input, prompt: input.prompt + "头" }).success,
    false,
  );
  assert.equal(
    optimizationSchema.safeParse({
      input: { ...input, prompt: input.prompt + "头" },
    }).success,
    false,
  );
});

test("structured TVC output can exceed the legacy 2000-character cap", () => {
  const result = parseOptimizationResult(
    JSON.stringify({
      ...valid,
      visual: "白".repeat(250),
      sound: "静".repeat(200),
      constraints: "杯".repeat(200),
      shots: Array.from({ length: 6 }, (_, i) => ({
        start: i * 2,
        end: (i + 1) * 2,
        description: "镜".repeat(300),
      })),
    }),
    "",
    { ...context, duration: 12 },
  );
  assert(result.prompt.length > 2000 && result.prompt.length <= 7000);
});
