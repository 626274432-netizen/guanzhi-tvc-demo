import test from "node:test";
import assert from "node:assert/strict";
import { checkUploadCapacity } from "../../packages/core/src/storage/capacity";

test("上传保留磁盘余量，并为图片与视频转换留空间", () => {
  const mib = 1024 ** 2;
  assert.doesNotThrow(() => checkUploadCapacity(2048 * mib, 50 * mib));
  assert.throws(() => checkUploadCapacity(1100 * mib, 10 * mib), {
    code: "STORAGE_FULL",
    status: 507,
  });
  assert.throws(() => checkUploadCapacity(1200 * mib, 50 * mib), {
    code: "STORAGE_FULL",
  });
  assert.doesNotThrow(() => checkUploadCapacity(1224 * mib, 50 * mib));
});
