import { fail } from "./errors";
export async function boundedBody(req: Request, limit: number) {
  if (Number(req.headers.get("content-length") || 0) > limit)
    fail(413, "TOO_LARGE", "请求数据过大。");
  const reader = req.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > limit) {
      await reader.cancel();
      fail(413, "TOO_LARGE", "请求数据过大。");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, length);
}
export function mediaResponse(
  bytes: Buffer,
  range: string | null,
  extra: Record<string, string>,
) {
  const headers = { ...extra, "Accept-Ranges": "bytes" };
  if (!range)
    return new Response(new Uint8Array(bytes), {
      headers: { ...headers, "Content-Length": String(bytes.length) },
    });
  const m = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!m || (!m[1] && !m[2]))
    return new Response(null, {
      status: 416,
      headers: { ...headers, "Content-Range": `bytes */${bytes.length}` },
    });
  const start = m[1] ? Number(m[1]) : Math.max(0, bytes.length - Number(m[2]));
  const end = m[1]
    ? m[2]
      ? Math.min(Number(m[2]), bytes.length - 1)
      : bytes.length - 1
    : bytes.length - 1;
  if (
    start >= bytes.length ||
    start > end ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end)
  )
    return new Response(null, {
      status: 416,
      headers: { ...headers, "Content-Range": `bytes */${bytes.length}` },
    });
  return new Response(new Uint8Array(bytes.subarray(start, end + 1)), {
    status: 206,
    headers: {
      ...headers,
      "Content-Length": String(end - start + 1),
      "Content-Range": `bytes ${start}-${end}/${bytes.length}`,
    },
  });
}
