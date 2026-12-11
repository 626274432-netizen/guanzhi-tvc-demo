import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  WATERMARK_POLICY_VERSION,
  shouldRemoveVisible,
} from "../../packages/core/src/watermark/policy";
import { describeSaveFailure } from "../../apps/worker/src/jobs/save-errors";
test("只有完整且有效的服务端水印快照才允许不加画面水印", () => {
  for (const value of [
    null,
    {},
    false,
    { removeVisible: true },
    { removeVisible: true, consentId: randomUUID(), policyVersion: "old" },
  ])
    assert.equal(shouldRemoveVisible(value), false);
  assert.equal(
    shouldRemoveVisible({
      removeVisible: true,
      consentId: randomUUID(),
      policyVersion: WATERMARK_POLICY_VERSION,
    }),
    true,
  );
});
test("隐式标识缺失给出明确交付阻断提示", () => {
  const r = describeSaveFailure("download", Error("IMPLICIT_MARK_MISSING"));
  assert.equal(r.code, "IMPLICIT_MARK_MISSING");
  assert.match(r.message, /阻止交付/);
});

import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { storageRoot } from "../../packages/core/src/config";
import { requireImplicitMark } from "../../packages/core/src/watermark/verify-output";
test("MP4 交付检查：拒绝无隐式标识文件并原样保留带标识文件", async () => {
  const key = "outputs/" + randomUUID() + ".mp4",
    file = path.join(storageRoot, key);
  const exec = promisify(execFile);
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const args = [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=blue:s=64x64:d=0.2",
      "-c:v",
      "libx264",
      "-y",
    ];
    await exec(process.env.FFMPEG_PATH || "/opt/homebrew/bin/ffmpeg", [
      ...args,
      file,
    ]);
    await assert.rejects(
      () => requireImplicitMark(key),
      /IMPLICIT_MARK_MISSING/,
    );
    await exec(process.env.FFMPEG_PATH || "/opt/homebrew/bin/ffmpeg", [
      ...args,
      "-metadata",
      "AIGC=" +
        JSON.stringify({
          Label: "1",
          ContentProducer: "TestFixture",
          ProduceID: "fixture-only",
        }),
      "-movflags",
      "use_metadata_tags",
      file,
    ]);
    const before = await fs.readFile(file);
    await requireImplicitMark(key);
    assert.deepEqual(await fs.readFile(file), before);
    await assert.rejects(
      () => requireImplicitMark("../secret"),
      /OUTPUT_INVALID_VIDEO/,
    );
  } finally {
    await fs.unlink(file).catch(() => {});
  }
});
