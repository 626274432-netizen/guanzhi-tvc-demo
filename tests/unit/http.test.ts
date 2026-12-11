import test from "node:test";
import assert from "node:assert/strict";
import { boundedBody, mediaResponse } from "../../packages/core/src/http";
test("视频字节范围支持正常播放与跳转，拒绝越界", async () => {
  const bytes = Buffer.from("0123456789");
  const r = mediaResponse(bytes, "bytes=2-5", {});
  assert.equal(r.status, 206);
  assert.equal(r.headers.get("content-range"), "bytes 2-5/10");
  assert.equal(await r.text(), "2345");
  assert.equal(await mediaResponse(bytes, "bytes=-3", {}).text(), "789");
  assert.equal(mediaResponse(bytes, "bytes=99-", {}).status, 416);
  assert.equal(mediaResponse(bytes, "bytes=3-1", {}).status, 416);
});
test("JSON 与上传请求即使没有 Content-Length 也受大小限制", async () => {
  const r = new Request("http://localhost", { method: "POST", body: "123456" });
  await assert.rejects(() => boundedBody(r, 5));
  const good = new Request("http://localhost", { method: "POST", body: "123" });
  assert.equal((await boundedBody(good, 5)).toString(), "123");
});

test("7000 Chinese prompt characters fit the bounded JSON request including JSON escapes", async () => {
  const { VIDEO_PROMPT_BODY_MAX_BYTES } =
    await import("../../packages/contracts/src/prompt");
  for (const text of [
    JSON.stringify({ prompt: "镜".repeat(7000) }),
    '{"prompt":"' + "\\u955c".repeat(7000) + '"}',
  ]) {
    const req = new Request("http://localhost", { method: "POST", body: text });
    const decoded = JSON.parse(
      (await boundedBody(req, VIDEO_PROMPT_BODY_MAX_BYTES)).toString("utf8"),
    );
    assert.equal(decoded.prompt.length, 7000);
  }
  await assert.rejects(() =>
    boundedBody(
      new Request("http://localhost", {
        method: "POST",
        body: "x".repeat(VIDEO_PROMPT_BODY_MAX_BYTES + 1),
      }),
      VIDEO_PROMPT_BODY_MAX_BYTES,
    ),
  );
});
