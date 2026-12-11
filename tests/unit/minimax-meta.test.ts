import test from "node:test";
import assert from "node:assert/strict";
import {
  MiniMaxMeta,
  metaArtifactUrl,
  metaUsage,
} from "../../packages/core/src/providers/minimax-meta";
import {
  metaQuota,
  quotaUnits,
} from "../../packages/core/src/points/relay-price";
import { actualCost, costBreakdown } from "../../packages/core/src/points";
import { allowedOutputUrl } from "../../packages/core/src/storage/official-output";
import type { GenerationInput } from "../../packages/core/src/generation/schema";
import { POLICY_VERSION } from "../../packages/core/src/config";
const id = "task_test123";
const input: GenerationInput = {
  mode: "text" as const,
  prompt: "白瓷杯产品展示",
  duration: 4,
  resolution: "768P" as const,
  ratio: "16:9" as const,
  assets: [],
  count: 1 as const,
  rightsConfirmed: true as const,
  policyVersion: POLICY_VERSION,
};
test("Meta pins the requested plugin and preserves H3 native input and watermark", async () => {
  let calls = 0;
  const p = new MiniMaxMeta(async (route, body: any) => {
    calls++;
    assert.equal(route, "/v1/tasks/minimax-meta");
    assert.equal(body.model, "MiniMax-H3");
    assert.equal(body.content[0].text, input.prompt);
    assert.equal(body.aigc_watermark, true);
    return { id, task_id: id };
  });
  assert.equal(await p.submit(input), id);
  assert.equal(calls, 1);
});
test("Meta ambiguous submission is not accepted as a video or repeated", async () => {
  let calls = 0;
  const p = new MiniMaxMeta(async () => {
    calls++;
    return { choices: [{ message: { content: "video prompt" } }] };
  });
  await assert.rejects(
    () => p.submit(input),
    (e: any) => e.uncertain === true,
  );
  assert.equal(calls, 1);
});
test("Meta validates task platform, exact identity and artifact host/path", async () => {
  const p = new MiniMaxMeta(async () => ({
    task_id: id,
    platform: "hailuo",
    status: "SUCCESS",
  }));
  await assert.rejects(() => p.query(id));
  assert.throws(() => metaArtifactUrl("https://evil.example/video.mp4", id));
  assert.throws(() =>
    metaArtifactUrl(
      "https://www.guanzhiyunchuang.cloud/v1/tasks/task_other/artifacts/video/content",
      id,
    ),
  );
  assert.throws(() =>
    allowedOutputUrl("https://www.guanzhiyunchuang.cloud/api/user/self"),
  );
  assert.doesNotThrow(() =>
    allowedOutputUrl(
      `https://www.guanzhiyunchuang.cloud/v1/tasks/${id}/artifacts/video/content?access=test`,
    ),
  );
});
const rows = [
  {
    type: 2,
    model_name: "MiniMax-H3",
    quota: 84247,
    other: JSON.stringify({
      task_id: id,
      request_path: "/v1/tasks/minimax-meta",
      usage_facts: {
        seconds: 4,
        input_video_seconds: 0,
        image_count_after_free: 0,
      },
    }),
  },
];
test("Meta settlement uses the exact task bill, not another request or missing usage", () => {
  assert.equal(metaUsage(rows, id).relay_quota, 84247);
  assert.throws(() => metaUsage(rows, "task_other"));
  assert.throws(() => metaUsage([...rows, ...rows], id));
  const pricing = { groupRatio: 3, exchangeRate: 7.3, quotaPerUnit: 500000 };
  assert.equal(metaQuota("768P", 4, 0, 0, pricing), 84247);
  assert.equal(quotaUnits(84247, pricing), 1230006);
  const snapshot = {
    ...costBreakdown({
      mode: "text",
      resolution: "768P",
      outputSeconds: 4,
      inputVideoMs: 0,
      imageCount: 0,
      audioMs: 0,
    }),
    relayPricing: pricing,
  };
  assert.equal(actualCost(snapshot, metaUsage(rows, id)).totalUnits, 1230006);
  assert.throws(() => actualCost(snapshot, null));
  assert.equal(metaQuota("2K", 8, 12, 7, pricing), 647260);
});
test("Meta delayed reference billing waits for the final adjustment and uses actual total once", () => {
  const expected = { inputSeconds: 5, imageCount: 1 };
  assert.throws(
    () => metaUsage(rows, id, expected),
    (e: any) => e.code === "RELAY_USAGE_PENDING",
  );
  const adjustment = {
    type: 2,
    model_name: "MiniMax-H3",
    quota: 92465,
    other: JSON.stringify({
      task_id: id,
      actual_quota: 176712,
      pre_consumed_quota: 84247,
      usage_facts: {
        seconds: 4,
        input_video_seconds: 5,
        image_count_after_free: 0,
      },
    }),
  };
  assert.equal(
    metaUsage([adjustment, ...rows], id, expected).relay_quota,
    176712,
  );
  const wrong = { ...adjustment, quota: 90000 };
  assert.throws(() => metaUsage([wrong, ...rows], id, expected));
  const refund = {
    ...adjustment,
    quota: -1,
    other: JSON.stringify({
      task_id: id,
      actual_quota: 84246,
      pre_consumed_quota: 84247,
      usage_facts: {
        seconds: 4,
        input_video_seconds: 0,
        image_count_after_free: 0,
      },
    }),
  };
  assert.equal(metaUsage([refund, ...rows], id).relay_quota, 84246);
});

test('次数任务取得成片后不依赖中转账单接口', async()=>{
 const calls:string[]=[];
 const provider=new MiniMaxMeta(async route=>{
  calls.push(route);
  if(route.endsWith('/artifacts'))return {task_id:id,artifacts:[{key:'video',type:'video',mime_type:'video/mp4',content_url:`https://www.guanzhiyunchuang.cloud/v1/tasks/${id}/artifacts/video/content`}]};
  if(route==='/api/log/token')throw Error('bill unavailable');
  return {task_id:id,platform:'minimax-meta',status:'SUCCESS'};
 },undefined,false);
 const result=await provider.query(id);
 assert.equal(result.status,'succeeded');assert.ok(result.content?.url);assert.equal(calls.includes('/api/log/token'),false);
});
