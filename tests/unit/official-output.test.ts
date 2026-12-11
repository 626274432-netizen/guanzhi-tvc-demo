import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { root, storageRoot } from "../../packages/core/src/config";
import { saveOfficialOutput } from "../../packages/core/src/storage/official-output";
import { describeSaveFailure } from "../../apps/worker/src/jobs/save-errors";
const url = "https://cdn.hailuoai.com/test.mp4";
test("保存完成但入库中断后复用原文件，不重复下载或修改字节", async () => {
  const id = randomUUID(),
    out = path.join(storageRoot, "outputs", id + ".mp4");
  let downloads = 0;
  try {
    const transfer = async (_url: string, dest: string) => {
      downloads++;
      await fs.copyFile(path.join(root, "tests/fixtures/mock-video.mp4"), dest);
    };
    const first = await saveOfficialOutput(id, url, transfer);
    const second = await saveOfficialOutput(id, url, async () => {
      throw Error("MUST_NOT_DOWNLOAD");
    });
    assert.deepEqual(second, first);
    assert.equal(downloads, 1);
    assert.ok(first.bytes > 0);
    // Corrupted leftovers do not pass as completed videos.
    await fs.writeFile(out, "incomplete video");
    const repaired = await saveOfficialOutput(id, url, transfer);
    assert.deepEqual(repaired, first);
    assert.equal(downloads, 2);
  } finally {
    await fs.unlink(out).catch(() => {});
  }
});
test("下载异常清理临时文件，拒绝伪造任务路径及非官方地址", async () => {
  const id = randomUUID(),
    dir = path.join(storageRoot, "outputs");
  await assert.rejects(
    saveOfficialOutput(id, url, async (_u, dest) => {
      await fs.writeFile(dest, "partial");
      throw Error("OUTPUT_TIMEOUT");
    }),
    /OUTPUT_TIMEOUT/,
  );
  assert.equal(
    (await fs.readdir(dir)).filter((x) => x.startsWith(id)).length,
    0,
  );
  await assert.rejects(
    saveOfficialOutput("../outside", url),
    /OUTPUT_TASK_ID_INVALID/,
  );
  await assert.rejects(
    saveOfficialOutput(id, "https://evil.example/video.mp4"),
    /OUTPUT_HOST_REJECTED/,
  );
});
test("保存错误区分下载、磁盘与对账，日志不泄露原始错误中的凭据或签名链接", () => {
  assert.equal(
    describeSaveFailure("download", Error("OUTPUT_TIMEOUT")).code,
    "OUTPUT_TIMEOUT",
  );
  assert.equal(
    describeSaveFailure("download", { code: "ENOSPC" }).code,
    "ENOSPC",
  );
  assert.equal(
    describeSaveFailure("settlement", Error("OFFICIAL_USAGE_MISSING")).code,
    "OFFICIAL_USAGE_MISSING",
  );
  const failure = describeSaveFailure(
    "settlement",
    Error("https://signed.example/?secret=value"),
  );
  assert.equal(failure.code, "OUTPUT_SETTLEMENT_FAILED");
  assert.ok(!JSON.stringify(failure).includes("secret"));
});

test("直接 DNS 超时时使用系统解析，仍固定到经过验证的公网地址", async () => {
  const { resolveOutputAddresses } =
    await import("../../packages/core/src/storage/official-output");
  let fallback = 0;
  const addresses = await resolveOutputAddresses("cdn.hailuoai.com", {
    direct: async () => {
      throw Object.assign(Error("timeout"), { code: "ETIMEOUT" });
    },
    system: async () => {
      fallback++;
      return ["8.8.8.8", "8.8.8.8"];
    },
  });
  assert.deepEqual(addresses, ["8.8.8.8"]);
  assert.equal(fallback, 1);
  await assert.rejects(
    resolveOutputAddresses("cdn.hailuoai.com", {
      direct: async () => ["127.0.0.1"],
      system: async () => {
        throw Error("MUST_NOT_FALLBACK_ON_PRIVATE_ADDRESS");
      },
    }),
    /OUTPUT_ADDRESS_REJECTED/,
  );
  await assert.rejects(
    resolveOutputAddresses("cdn.hailuoai.com", {
      direct: async () => {
        throw Error("ETIMEOUT");
      },
      system: async () => ["10.0.0.1", "8.8.8.8"],
    }),
    /OUTPUT_ADDRESS_REJECTED/,
  );
  await assert.rejects(
    resolveOutputAddresses("cdn.hailuoai.com", {
      direct: async () => {
        throw Error("ETIMEOUT");
      },
      system: async () => {
        throw Error("private resolver details");
      },
    }),
    /OUTPUT_DNS_FAILED/,
  );
});
test("DNS、传输中断和校验工具错误可定位且不会泄露签名链接", () => {
  for (const code of [
    "ETIMEOUT",
    "OUTPUT_DNS_FAILED",
    "EHOSTUNREACH",
    "ENETUNREACH",
    "ERR_STREAM_PREMATURE_CLOSE",
    "OUTPUT_PROBE_UNAVAILABLE",
    "OUTPUT_PROBE_TIMEOUT",
  ]) {
    const result = describeSaveFailure("download", {
      code,
      message: "https://signed.example/?secret=value",
    });
    assert.equal(result.code, code);
    assert(!JSON.stringify(result).includes("secret"));
  }
});
