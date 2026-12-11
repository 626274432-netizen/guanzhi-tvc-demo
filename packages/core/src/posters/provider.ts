import { isDemo, demoImage } from "../demo";
import fs from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import { root } from "../config";
import { fail } from "../errors";
import { IMAGE_MODEL, type ImagePrice, type PosterInput } from "./schema";

export const IMAGE_ORIGIN = "https://www.128api.com";
const IMAGE_CONFIG = path.join(root, ".local/128api上游测试.env");
function imageKey() {
  if (!fs.existsSync(IMAGE_CONFIG)) throw Error("IMAGE_KEY_NOT_CONFIGURED");
  const config = parseEnv(fs.readFileSync(IMAGE_CONFIG, "utf8"));
  if (
    config.UPSTREAM_128_BASE_URL?.replace(/\/$/, "") !== IMAGE_ORIGIN + "/v1" ||
    !config.UPSTREAM_128_API_KEY?.trim()
  )
    throw Error("IMAGE_CONFIG_INVALID");
  return config.UPSTREAM_128_API_KEY.trim();
}

let cached: { at: number; value: ImagePrice } | undefined;
export async function imagePricing(): Promise<ImagePrice> {
  if (cached && Date.now() - cached.at < 30000) return cached.value;
  try {
    const key = imageKey();
    const [p, s, models] = await Promise.all(
      ["/api/pricing", "/api/status", "/v1/models"].map(async (route) => {
        const r = await fetch(IMAGE_ORIGIN + route, {
          redirect: "error",
          headers:
            route === "/v1/models"
              ? { Authorization: "Bearer " + key }
              : undefined,
          signal: AbortSignal.timeout(12000),
        });
        if (!r.ok) throw Error("IMAGE_PRICE_HTTP_" + r.status);
        return r.json();
      }),
    );
    const m = p.data?.find((x: any) => x.model_name === IMAGE_MODEL);
    const ratios = Object.fromEntries(
      (m?.enable_groups || [])
        .map((name: string) => [name, p.group_ratio?.[name]])
        .filter(
          (pair: [string, number]) => Number.isFinite(pair[1]) && pair[1] > 0,
        ),
    ) as Record<string, number>;
    if (
      m?.quota_type !== 0 ||
      !(m.model_ratio > 0) ||
      !(m.completion_ratio > 0) ||
      !(m.image_ratio > 0) ||
      !m.supported_endpoint_types?.includes("image-generation") ||
      !m.supported_endpoint_types?.includes("OpenAI image edit") ||
      !Array.isArray(models.data) ||
      !models.data.some((x: any) => x.id === IMAGE_MODEL) ||
      Object.keys(ratios).length !== m.enable_groups.length ||
      !(s.data?.usd_exchange_rate > 0) ||
      !(s.data?.quota_per_unit > 0)
    )
      throw Error("IMAGE_PRICE_MISMATCH");
    const value: ImagePrice = {
      provider: "128api",
      group: "maximum-quote",
      groupRatio: Math.max(...Object.values(ratios)),
      groupRatios: ratios,
      modelRatio: m.model_ratio,
      completionRatio: m.completion_ratio,
      imageRatio: m.image_ratio,
      exchangeRate: s.data.usd_exchange_rate,
      quotaPerUnit: s.data.quota_per_unit,
    };
    cached = { at: Date.now(), value };
    return value;
  } catch {
    fail(
      503,
      "IMAGE_PRICE_UNAVAILABLE",
      "图片生成服务暂不可用，请联系管理员。",
    );
  }
}

export class ImageCallError extends Error {
  constructor(
    public code: string,
    public uncertain: boolean,
    public requestId: string | null = null,
  ) {
    super(code);
  }
}

export async function requestImage(
  input: PosterInput,
  images: Buffer[],
  mask?: Buffer,
  transport: typeof fetch = fetch,
) {
  if (isDemo()) return demoImage(input, images);
  let key: string;
  try {
    key = imageKey();
  } catch {
    throw new ImageCallError("IMAGE_KEY_NOT_CONFIGURED", false);
  }
  let body: BodyInit;
  const headers: Record<string, string> = {
    Authorization: "Bearer " + key,
    Accept: "application/json",
  };
  const fields = {
    model: IMAGE_MODEL,
    prompt: input.prompt,
    size: input.size,
    n: "1",
    ...(input.quality === "auto" ? {} : { quality: input.quality }),
  };
  if (images.length) {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    f.set("response_format", "b64_json");
    // 上游图片编辑示例对多张输入重复使用 image 字段。
    for (let i = 0; i < images.length; i++)
      f.append(
        "image",
        new Blob([new Uint8Array(images[i])], { type: "image/png" }),
        "reference-" + i + ".png",
      );
    if (mask)
      f.set(
        "mask",
        new Blob([new Uint8Array(mask)], { type: "image/png" }),
        "mask.png",
      );
    body = f;
  } else {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify({ ...fields, n: 1 });
  }
  let r: Response;
  try {
    r = await transport(
      IMAGE_ORIGIN + "/v1/images/" + (images.length ? "edits" : "generations"),
      {
        method: "POST",
        redirect: "error",
        headers,
        body,
        signal: AbortSignal.timeout(600000),
      },
    );
  } catch {
    throw new ImageCallError("SUBMISSION_UNKNOWN", true);
  }
  // 128api 的 x-api-request-id 对应消费日志 other.request_id；
  // x-oneapi-request-id 是另一条上游链路编号，不能用于积分对账。
  let requestId =
    r.headers.get("x-api-request-id") ||
    r.headers.get("x-oneapi-request-id") ||
    r.headers.get("x-request-id");
  if (!r.ok) {
    const raw = await r.text().catch(() => "");
    let error: any;
    try {
      error = JSON.parse(raw.slice(0, 8192)).error;
    } catch {}
    requestId ??=
      /request id:\s*([A-Za-z0-9_-]+)/i.exec(error?.message || "")?.[1] || null;
    throw new ImageCallError(
      error?.code === "local:insufficient_quota"
        ? "IMAGE_ACCOUNT_QUOTA_EMPTY"
        : r.status === 429
          ? "IMAGE_RATE_LIMIT"
          : "IMAGE_HTTP_" + r.status,
      ![400, 401, 402, 403, 404, 413, 422, 429].includes(r.status),
      requestId,
    );
  }
  const reader = r.body?.getReader();
  if (!reader)
    throw new ImageCallError("INVALID_IMAGE_RESPONSE", true, requestId);
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 120 * 1024 * 1024) {
      await reader.cancel();
      throw new ImageCallError("IMAGE_RESPONSE_TOO_LARGE", true, requestId);
    }
    chunks.push(value);
  }
  let data;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    throw new ImageCallError("INVALID_IMAGE_RESPONSE", true, requestId);
  }
  return { requestId, data };
}

export async function imageBills() {
  if (isDemo()) return [];
  const url = new URL(IMAGE_ORIGIN + "/api/log/token");
  url.searchParams.set("key", imageKey());
  url.searchParams.set("page_size", "100");
  const rows: any[] = [];
  for (let page = 1; page <= 10; page++) {
    url.searchParams.set("p", String(page));
    const r = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw Error("BILL_UNAVAILABLE");
    const d = await r.json();
    if (page === 1 && d.success === false && d.message === "record not found")
      return [];
    if (d.success !== true || !Array.isArray(d.data?.items))
      throw Error("BILL_INVALID");
    rows.push(...d.data.items);
    if (
      !d.data.items.length ||
      rows.length >= Number(d.data.total) ||
      d.data.items.length < 100
    )
      break;
  }
  return rows.map((row: any) => {
    let other: any;
    try {
      other = typeof row.other === "string" ? JSON.parse(row.other) : row.other;
    } catch {
      other = null;
    }
    return { ...row, request_id: other?.request_id || null };
  });
}
