import test from "node:test";
import assert from "node:assert/strict";
import {
  costBreakdown,
  actualCost,
  toPoints,
  toUnits,
} from "../../packages/core/src/points";
const base = {
  mode: "text",
  resolution: "768P" as const,
  outputSeconds: 10,
  inputVideoMs: 0,
  imageCount: 0,
  audioMs: 0,
};
test("文生和图生按输出秒数报价：768P 0.5，2K 0.8 积分/秒", () => {
  assert.equal(toPoints(costBreakdown(base).totalUnits), 5);
  assert.equal(
    toPoints(
      costBreakdown({
        ...base,
        mode: "frames",
        resolution: "2K",
        imageCount: 2,
      }).totalUnits,
    ),
    8,
  );
});
test("多参考图片前五张免费，音频免费，视频按输出分辨率计费", () => {
  const s = costBreakdown({
    ...base,
    mode: "reference",
    imageCount: 7,
    inputVideoMs: 4000,
    audioMs: 10000,
  });
  assert.equal(toPoints(s.totalUnits), 7.4);
  assert.equal(s.lines[2].points, 0.4);
  assert.equal(s.lines[3].points, 0);
  assert.equal(
    toPoints(
      costBreakdown({
        ...base,
        resolution: "2K",
        imageCount: 7,
        inputVideoMs: 4000,
      }).totalUnits,
    ),
    11.6,
  );
});
test("小数参考视频向上预留，官方用量结算退回差额", () => {
  const s = costBreakdown({ ...base, inputVideoMs: 4200 });
  assert.equal(s.inputSeconds, 5);
  assert.equal(toPoints(s.totalUnits), 7.5);
  const a = actualCost(s, {
    output_seconds: 10,
    input_seconds: 4,
    input_image_count: 0,
  });
  assert.equal(toPoints(a.totalUnits), 7);
});
test("成功结算使用报价时费率并校验官方用量，不按播放器时长计费", () => {
  const s = costBreakdown(base);
  s.rate = 700000;
  assert.equal(toPoints(actualCost(s, { output_seconds: 10 }).totalUnits), 7);
  assert.throws(() => actualCost(s, null));
  assert.throws(() => actualCost(s, { output_seconds: 999 }));
  assert.throws(() =>
    actualCost({ ...s, imageCount: 1 }, { output_seconds: 10 }),
  );
});
test("积分以整数微单位运算，0.1加0.2不会累积浮点误差", () => {
  assert.equal(toPoints(toUnits(0.1) + toUnits(0.2)), 0.3);
  assert.equal(toUnits(0.000001), 1);
  assert.throws(() => toUnits(0.0000001));
  assert.throws(() => toUnits(NaN));
});
