import test from "node:test";
import assert from "node:assert/strict";
import {
  callText,
  textRequestBody,
  textSettings,
} from "../../packages/core/src/providers/text-model";

test("relay text uses exact GPT model and sends no MiniMax-only options", async () => {
  const before = process.env.TEXT_PROVIDER;
  process.env.TEXT_PROVIDER = "guanzhi-relay";
  try {
    const settings = textSettings({
      RELAY_BASE_URL: "https://www.guanzhiyunchuang.cloud/v1",
      RELAY_API_KEY: "unit-test-only",
    });
    const body = textRequestBody(
      [{ role: "user", content: "JSON" }],
      8000,
      settings,
    );
    assert.equal(body.model, "gpt-5.6-sol");
    assert.equal("thinking" in body, false);
    assert.equal("reasoning_split" in body, false);
    assert.equal("temperature" in body, false);
    assert.deepEqual((body as any).response_format, { type: "json_object" });
    let calls = 0;
    await assert.rejects(
      callText(
        [],
        100,
        (async (url, init) => {
          calls++;
          assert.equal(
            url,
            "https://www.guanzhiyunchuang.cloud/v1/chat/completions",
          );
          assert.equal(init?.redirect, "error");
          return Response.json(
            { error: { code: "insufficient_user_quota" } },
            { status: 403 },
          );
        }) as typeof fetch,
        settings,
      ),
      (e: any) => e.code === "TEXT_BALANCE" && e.status === 503,
    );
    assert.equal(
      calls,
      1,
      "paid submissions must not be retried automatically",
    );
    await assert.rejects(
      callText(
        [],
        100,
        (async () =>
          Response.json(
            { error: { code: "invalid_api_key" } },
            { status: 401 },
          )) as typeof fetch,
        settings,
      ),
      (e: any) => e.code === "TEXT_AUTH",
    );
  } finally {
    if (before === undefined) delete process.env.TEXT_PROVIDER;
    else process.env.TEXT_PROVIDER = before;
  }
});

test("official text configuration stays available for rollback", () => {
  const before = process.env.TEXT_PROVIDER;
  delete process.env.TEXT_PROVIDER;
  try {
    assert.equal(textSettings().model, "MiniMax-M3");
    assert.equal(textSettings().base, "https://api.minimax.cn/v1");
    assert.equal((textRequestBody([], 4000) as any).thinking?.type, "disabled");
  } finally {
    if (before !== undefined) process.env.TEXT_PROVIDER = before;
  }
});
