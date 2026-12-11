import test from "node:test";
import assert from "node:assert/strict";
import {
  posterSchema,
  validImageSize,
  matchedImageBill,
  estimateImageUnits,
  IMAGE_PRICE_EXPR,
  POSTER_POLICY,
} from "../../packages/core/src/posters/schema";
import { parsePoster } from "../../packages/core/src/posters";
import {
  requestImage,
  imageBills,
  ImageCallError,
} from "../../packages/core/src/posters/provider";
const input: import("../../packages/core/src/posters/schema").PosterInput = {
  model: "gpt-image-2" as const,
  prompt: "产品海报",
  size: "1024x1024",
  quality: "auto" as const,
  assetIds: [],
  operation: "generate" as const,
  rightsConfirmed: true as const,
  policyVersion: POSTER_POLICY,
};
const price = {
  group: "vip",
  groupRatio: 1,
  exchangeRate: 7.3,
  quotaPerUnit: 500000,
  expression: IMAGE_PRICE_EXPR,
};
test("海报参数区分模型文档能力与当前实际可用通道", () => {
  assert.ok(validImageSize("3840x2160"));
  assert.ok(!validImageSize("4000x4000"));
  assert.ok(!validImageSize("1025x1024"));
  assert.ok(!validImageSize("256x256"));
  assert.ok(
    posterSchema.safeParse({ ...input, prompt: "字".repeat(32000) }).success,
  );
  assert.ok(
    !posterSchema.safeParse({ ...input, prompt: "字".repeat(32001) }).success,
  );
  assert.throws(() => parsePoster({ ...input, rightsConfirmed: false }));
  assert.equal(parsePoster({ ...input, quality: "high" }).quality, "high");
  assert.throws(() => parsePoster({ ...input, model: "midjourney" }));
  assert.equal(
    parsePoster({
      ...input,
      assetIds: ["12345678-1234-4234-8234-123456789012"],
    }).assetIds.length,
    1,
  );
  for (const size of [
    "1536x864",
    "864x1536",
    "1536x1152",
    "1152x1536",
    "3840x2160",
    "1280x960",
  ])
    assert.equal(parsePoster({ ...input, size }).size, size);
  assert.throws(() => parsePoster({ ...input, size: "4096x4096" }));
  assert.ok(estimateImageUnits(input, [], price) > 0);
});
test("图片费用只匹配精确请求与分组账单，拒绝错单、重复单和价格变更", () => {
  const bill = {
    type: 2,
    model_name: "gpt-image-2",
    request_id: "r1",
    group: "vip",
    quota: 2993,
    other: JSON.stringify({
      group_ratio: 1,
      expr_b64: Buffer.from(IMAGE_PRICE_EXPR).toString("base64"),
    }),
  };
  assert.equal(matchedImageBill([bill], "r1", price)?.units, 43698);
  assert.equal(matchedImageBill([bill], "r2", price), null);
  assert.equal(matchedImageBill([bill, bill], "r1", price), null);
  assert.equal(
    matchedImageBill([{ ...bill, group: "default" }], "r1", price),
    null,
  );
  assert.equal(matchedImageBill([{ ...bill, quota: NaN }], "r1", price), null);
  const direct = {
    provider: "128api" as const,
    group: "maximum-quote",
    groupRatio: 1.35,
    groupRatios: { "Azure-Gpt-6": 1.35, "Codex-Gpt-2": 0.088245 },
    modelRatio: 2.5,
    completionRatio: 6,
    imageRatio: 1.6,
    exchangeRate: 6.728833,
    quotaPerUnit: 500000,
  };
  const directEstimate = estimateImageUnits(input, [], direct) / 1e6;
  assert.ok(directEstimate > 0.05 && directEstimate < 0.1);
  const directEditEstimate =
    estimateImageUnits(input, [{ width: 1024, height: 1024 }], direct) / 1e6;
  assert.ok(directEditEstimate > directEstimate);
  assert.ok(directEditEstimate < 0.2);
  const directBill = {
    ...bill,
    group: "Azure-Gpt-6",
    other: JSON.stringify({ group_ratio: 1.35, model_ratio: 2.5 }),
  };
  assert.equal(matchedImageBill([directBill], "r1", direct)?.units, 40279);
  assert.equal(
    matchedImageBill([{ ...directBill, group: "vip" }], "r1", direct),
    null,
  );
  assert.equal(
    matchedImageBill(
      [{ ...directBill, other: JSON.stringify({ model_ratio: 3 }) }],
      "r1",
      direct,
    ),
    null,
  );
});
test("Image 2 仅请求 128api，默认省略可选画质且不自动重试不明结果", async () => {
  let calls = 0;
  const result = await requestImage(
    input,
    [],
    undefined,
    async (url, options) => {
      calls++;
      assert.equal(url, "https://www.128api.com/v1/images/generations");
      assert.equal(options?.redirect, "error");
      const body = JSON.parse(options?.body as string);
      assert.equal(body.n, 1);
      assert.equal(body.model, "gpt-image-2");
      assert.ok(!("quality" in body));
      assert.ok(!("output_format" in body));
      return Response.json(
        { data: [] },
        {
          headers: {
            "x-api-request-id": "r1",
            "x-oneapi-request-id": "different-upstream-id",
          },
        },
      );
    },
  );
  assert.equal(result.requestId, "r1");
  assert.equal(calls, 1);
  await requestImage(
    input,
    [Buffer.from("image")],
    undefined,
    async (url, options) => {
      assert.equal(url, "https://www.128api.com/v1/images/edits");
      const form = options?.body as FormData;
      assert.equal(form.get("model"), "gpt-image-2");
      assert.equal(form.get("response_format"), "b64_json");
      assert.equal(form.getAll("image").length, 1);
      return Response.json({ data: [] });
    },
  );
  await assert.rejects(
    requestImage(
      input,
      [],
      undefined,
      async () => new Response("", { status: 502 }),
    ),
    (e: any) => e instanceof ImageCallError && e.uncertain,
  );
  await assert.rejects(
    requestImage(
      input,
      [],
      undefined,
      async () => new Response("", { status: 400 }),
    ),
    (e: any) => !e.uncertain,
  );
  await assert.rejects(
    requestImage(input, [], undefined, async () =>
      Response.json(
        { error: { message: "The request rate limit has been reached." } },
        { status: 429, headers: { "x-api-request-id": "limited-request" } },
      ),
    ),
    (e: any) =>
      e instanceof ImageCallError &&
      e.code === "IMAGE_RATE_LIMIT" &&
      !e.uncertain &&
      e.requestId === "limited-request",
  );
  await assert.rejects(
    requestImage(input, [], undefined, async () =>
      Response.json(
        {
          error: {
            code: "local:insufficient_quota",
            message: "user quota is not enough (request id: direct-1)",
          },
        },
        { status: 403 },
      ),
    ),
    (e: any) =>
      e.code === "IMAGE_ACCOUNT_QUOTA_EMPTY" &&
      !e.uncertain &&
      e.requestId === "direct-1",
  );
});
test("128api 账单从 token 查询的分页 items 中按本地请求编号提取", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.equal(new URL(String(url)).origin, "https://www.128api.com");
    assert.equal(new URL(String(url)).pathname, "/api/log/token");
    assert.ok(new URL(String(url)).searchParams.get("key"));
    assert.equal(new URL(String(url)).searchParams.get("page_size"), "100");
    return Response.json({
      success: true,
      data: {
        items: [
          {
            type: 2,
            model_name: "gpt-image-2",
            group: "Azure-Gpt-4",
            quota: 1977,
            other: JSON.stringify({
              request_id: "local-request-1",
              group_ratio: 0.66,
              model_ratio: 2.5,
            }),
          },
        ],
      },
    });
  };
  try {
    const rows = await imageBills();
    assert.equal(rows[0].request_id, "local-request-1");
    assert.equal(
      matchedImageBill(rows, "local-request-1", {
        provider: "128api",
        group: "maximum-quote",
        groupRatio: 1.35,
        groupRatios: { "Azure-Gpt-4": 0.66 },
        modelRatio: 2.5,
        exchangeRate: 6.728833,
        quotaPerUnit: 500000,
      })?.quota,
      1977,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
