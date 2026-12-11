import fs from "node:fs/promises";
import { storageRoot } from "../config";
import { fail } from "../errors";

// Production uploads are not capped by a lifetime count. Leave disk headroom
// for the database, worker output and temporary image/media conversion files.
export function checkUploadCapacity(
  availableBytes: number,
  incomingBytes: number,
) {
  const reserve = 1024 ** 3;
  const conversionHeadroom = Math.max(128 * 1024 ** 2, incomingBytes * 4);
  if (availableBytes < reserve + conversionHeadroom)
    fail(
      507,
      "STORAGE_FULL",
      "素材存储空间暂时不足，请联系管理员扩容后再上传。已有作品不受影响。",
    );
}

export async function ensureUploadCapacity(incomingBytes: number) {
  await fs.mkdir(storageRoot, { recursive: true });
  const disk = await fs.statfs(storageRoot);
  checkUploadCapacity(disk.bavail * disk.bsize, incomingBytes);
}
