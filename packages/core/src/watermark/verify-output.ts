import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { storageRoot } from "../config";
const exec = promisify(execFile);
export async function requireImplicitMark(key: string) {
  if (!/^outputs\/[a-f0-9-]{36}\.mp4$/i.test(key))
    throw Error("OUTPUT_INVALID_VIDEO");
  const { stdout } = await exec(
    process.env.FFPROBE_PATH || "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format_tags=AIGC",
      "-of",
      "json",
      path.join(storageRoot, key),
    ],
    { timeout: 15000, maxBuffer: 100000 },
  );
  try {
    const tags = JSON.parse(stdout).format?.tags || {};
    const mark = JSON.parse(tags.AIGC || tags.aigc || "{}");
    if (String(mark.Label) !== "1" || !mark.ContentProducer || !mark.ProduceID)
      throw Error();
  } catch {
    throw Error("IMPLICIT_MARK_MISSING");
  }
}
