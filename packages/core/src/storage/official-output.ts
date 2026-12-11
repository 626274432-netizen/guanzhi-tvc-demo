import https from "node:https";
import dns from "node:dns/promises";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { storageRoot } from "../config";
const exec = promisify(execFile);
// 只接收官方查询返回的 CDN 域名；新增域名必须在联调中核对归属。
export function allowedOutputUrl(raw: string) {
  const u = new URL(raw);
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    (u.port && u.port !== "443") ||
    (!(
      u.hostname === "www.guanzhiyunchuang.cloud" &&
      /^\/v1\/tasks\/task_[A-Za-z0-9_-]+\/artifacts\/video\/content$/.test(
        u.pathname,
      )
    ) &&
      u.hostname !== "algeng-video-infer.oss-cn-shanghai.aliyuncs.com" &&
      !["hailuoai.com", "minimaxi.com", "minimax.io", "minimax.chat"].some(
        (d) => u.hostname === d || u.hostname.endsWith("." + d),
      ))
  )
    throw new Error("OUTPUT_HOST_REJECTED");
  return u;
}
export function isPublicV4(ip: string) {
  const p = ip.split(".").map(Number);
  return (
    p.length === 4 &&
    p.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) &&
    ![0, 10, 127].includes(p[0]) &&
    p[0] < 224 &&
    !(p[0] === 169 && p[1] === 254) &&
    !(p[0] === 172 && p[1] >= 16 && p[1] <= 31) &&
    !(p[0] === 192 && (p[1] === 168 || p[1] === 0)) &&
    !(p[0] === 100 && p[1] >= 64 && p[1] <= 127) &&
    !(p[0] === 198 && [18, 19, 51].includes(p[1])) &&
    !(p[0] === 203 && p[1] === 0)
  );
}
// c-ares DNS may be unavailable on a changing local network even when the
// operating system resolver works. Both paths must pass the same SSRF check.
export async function resolveOutputAddresses(
  hostname: string,
  resolvers = {
    direct: (host: string) =>
      new dns.Resolver({ timeout: 5000, tries: 2 }).resolve4(host),
    system: async (host: string) =>
      (await dns.lookup(host, { family: 4, all: true })).map((x) => x.address),
  },
) {
  let addresses: string[];
  try {
    addresses = await resolvers.direct(hostname);
  } catch {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      addresses = await Promise.race([
        resolvers.system(hostname),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(Error("OUTPUT_DNS_FAILED")), 5000);
        }),
      ]);
    } catch {
      throw Error("OUTPUT_DNS_FAILED");
    } finally {
      clearTimeout(timer);
    }
  }
  if (!addresses.length || addresses.some((a) => !isPublicV4(a)))
    throw Error("OUTPUT_ADDRESS_REJECTED");
  return [...new Set(addresses)];
}
async function download(
  raw: string,
  destination: string,
  redirects = 0,
): Promise<void> {
  if (redirects > 3) throw new Error("OUTPUT_REDIRECT_LIMIT");
  const url = allowedOutputUrl(raw);
  const addresses = await resolveOutputAddresses(url.hostname);
  const next = await new Promise<string | null>((resolve, reject) => {
    let settled = false;
    const done = (e?: unknown, next: string | null = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      e ? reject(e) : resolve(next);
    };
    const req = https.get(
      url,
      {
        family: 4,
        agent: false,
        lookup: ((_hostname: any, options: any, callback: any) =>
          options.all
            ? callback(null, [{ address: addresses[0], family: 4 }])
            : callback(null, addresses[0], 4)) as any,
      },
      async (res) => {
        try {
          if ([301, 302, 303, 307, 308].includes(res.statusCode || 0)) {
            res.resume();
            if (!res.headers.location) throw Error("OUTPUT_REDIRECT_INVALID");
            done(undefined, new URL(res.headers.location, url).toString());
            return;
          }
          if (
            res.statusCode !== 200 ||
            Number(res.headers["content-length"] || 0) > 200 * 1024 * 1024
          ) {
            res.destroy();
            throw Error("OUTPUT_DOWNLOAD_REJECTED");
          }
          const file = await fs.open(destination, "w", 0o600);
          let bytes = 0;
          try {
            for await (const chunk of res) {
              bytes += chunk.length;
              if (bytes > 200 * 1024 * 1024) {
                res.destroy();
                throw Error("OUTPUT_TOO_LARGE");
              }
              await file.write(chunk);
            }
            if (!bytes) throw Error("OUTPUT_EMPTY");
          } finally {
            await file.close();
          }
          done();
        } catch (e) {
          done(e);
        }
      },
    );
    const timer = setTimeout(
      () => req.destroy(new Error("OUTPUT_TIMEOUT")),
      120000,
    );
    req.on("error", (e) => done(e));
  });
  if (next) await download(next, destination, redirects + 1);
}
async function inspectOutput(file: string, key: string) {
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size === 0 || stat.size > 200 * 1024 * 1024)
    throw Error("OUTPUT_INVALID_VIDEO");
  const { stdout } = await exec(
    process.env.FFPROBE_PATH || "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration:stream=codec_type,codec_name,width,height",
      "-of",
      "json",
      file,
    ],
    { timeout: 15000, maxBuffer: 100000 },
  ).catch((e: NodeJS.ErrnoException & { killed?: boolean }) => {
    if (["EACCES", "EPERM", "ENOSPC"].includes(e.code || "")) throw e;
    if (e.code === "ENOENT") throw Error("OUTPUT_PROBE_UNAVAILABLE");
    if (e.killed) throw Error("OUTPUT_PROBE_TIMEOUT");
    throw Error("OUTPUT_INVALID_VIDEO");
  });
  const info = JSON.parse(stdout),
    video = info.streams?.find((s: any) => s.codec_type === "video");
  if (
    !video ||
    !["h264", "hevc", "av1"].includes(video.codec_name) ||
    !(Number(info.format?.duration) > 0) ||
    Number(info.format.duration) > 30
  )
    throw Error("OUTPUT_INVALID_VIDEO");
  const bytes = await fs.readFile(file);
  return {
    key,
    bytes: bytes.length,
    sha: createHash("sha256").update(bytes).digest("hex"),
    duration: Number(info.format.duration),
    width: video.width,
    height: video.height,
  };
}
export async function saveOfficialOutput(
  id: string,
  url: string,
  transfer = download,
) {
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id))
    throw Error("OUTPUT_TASK_ID_INVALID");
  allowedOutputUrl(url);
  const directory = path.join(storageRoot, "outputs");
  await fs.mkdir(directory, { recursive: true });
  const key = path.join("outputs", id + ".mp4"),
    out = path.join(storageRoot, key),
    tmp = out + "." + randomUUID() + ".part";
  // A complete file survives database/settlement retries. Revalidate it before reusing.
  try {
    return await inspectOutput(out, key);
  } catch (e) {
    if (
      ["EACCES", "EPERM", "ENOSPC"].includes(
        (e as NodeJS.ErrnoException)?.code || "",
      )
    )
      throw e;
  }
  try {
    await transfer(url, tmp);
    const output = await inspectOutput(tmp, key);
    await fs.rename(tmp, out);
    // Preserve the original upstream bytes, audio, AI marking, and metadata.
    return output;
  } finally {
    await fs.unlink(tmp).catch(() => {});
  }
}
