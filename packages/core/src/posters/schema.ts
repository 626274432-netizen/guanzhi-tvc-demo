import { z } from "zod";
export const IMAGE_MODEL = "gpt-image-2";
export const IMAGE_PRICE_EXPR =
  'tier("standard", p * 5 + cr * 1.25 + img * 8 + img_cr * 2 + c * 30)';
export const POSTER_POLICY = "poster-2026-09-29.1";
// 比例是产品预设，实际请求只传模型文档的 WIDTHxHEIGHT；不使用成功样本白名单限制尺寸。
export const posterSizes = [
  { value: "1024x1024", label: "1:1 方形" },
  { value: "1536x864", label: "16:9 横版" },
  { value: "864x1536", label: "9:16 竖版" },
  { value: "1536x1152", label: "4:3 横版" },
  { value: "1152x1536", label: "3:4 竖版" },
  { value: "1536x1024", label: "3:2 横版" },
  { value: "1024x1536", label: "2:3 竖版" },
  { value: "1792x768", label: "21:9 宽屏" },
  { value: "2048x2048", label: "1:1 · 2K" },
  { value: "2048x1152", label: "16:9 · 2K" },
  { value: "1152x2048", label: "9:16 · 2K" },
  { value: "3840x2160", label: "16:9 · 4K" },
  { value: "2160x3840", label: "9:16 · 4K" },
];
export function validImageSize(size: string) {
  const m = /^(\d{3,4})x(\d{3,4})$/.exec(size);
  if (!m) return false;
  const w = Number(m[1]),
    h = Number(m[2]);
  return (
    w % 16 === 0 &&
    h % 16 === 0 &&
    Math.max(w, h) <= 3840 &&
    Math.max(w, h) / Math.min(w, h) <= 3 &&
    w * h >= 655360 &&
    w * h <= 8294400
  );
}
export const posterSchema = z
  .object({
    model: z.literal(IMAGE_MODEL),
    prompt: z.string().trim().min(1).max(32000),
    size: z.string().refine(validImageSize),
    quality: z.enum(["auto", "low", "medium", "high"]).default("auto"),
    assetIds: z.array(z.uuid()).max(4).default([]),
    maskId: z.uuid().optional(),
    sourceImageId: z.uuid().optional(),
    operation: z
      .enum(["generate", "edit", "mask", "expand", "variation"])
      .default("generate"),
    rightsConfirmed: z.literal(true),
    policyVersion: z.literal(POSTER_POLICY),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (new Set(v.assetIds).size !== v.assetIds.length)
      ctx.addIssue({ code: "custom", message: "参考图重复" });
    if (v.operation !== "generate" && !v.sourceImageId)
      ctx.addIssue({ code: "custom", message: "请选择原图" });
    if (v.operation === "mask" && !v.maskId)
      ctx.addIssue({ code: "custom", message: "请涂选修改区域" });
    if (v.maskId && v.operation !== "mask")
      ctx.addIssue({ code: "custom", message: "蒙版只能用于局部修改" });
  });
export type PosterInput = z.infer<typeof posterSchema>;
export type ImagePrice = {
  provider?: "128api";
  group: string;
  groupRatio: number;
  exchangeRate: number;
  quotaPerUnit: number;
  expression?: string;
  groupRatios?: Record<string, number>;
  modelRatio?: number;
  completionRatio?: number;
  imageRatio?: number;
};
// 输出 token 预估基于官方同尺寸参考表；非固定售价，最终按精确匹配 request_id 的通道账单结算。
export function estimateImageUnits(
  input: PosterInput,
  images: { width: number; height: number }[],
  price: ImagePrice,
) {
  const [w, h] = input.size.split("x").map(Number);
  const pixels = w * h;
  if (price.provider === "128api") {
    // 128api 实测账单按 token 和分组倍率计：文字输入 + 图片输入 × image_ratio
    // + 图片输出 × completion_ratio。1024² 样本输出 196 tokens，图片输入
    // 约为 32×32 patches；其他尺寸按面积外推，实际仍以请求编号对应账单为准。
    const textTokens = Math.ceil(Buffer.byteLength(input.prompt, "utf8") / 2);
    const imageTokens = images.reduce(
      (n, i) => n + Math.ceil(i.width / 32) * Math.ceil(i.height / 32),
      0,
    );
    const outputTokens = Math.ceil((196 * pixels) / 1048576);
    const quota =
      (textTokens +
        imageTokens * (price.imageRatio || 1) +
        outputTokens * (price.completionRatio || 1)) *
      (price.modelRatio || 1) *
      price.groupRatio;
    return Math.max(
      1,
      Math.ceil((quota / price.quotaPerUnit) * price.exchangeRate * 1e6),
    );
  }
  const square = w === h;
  const standardPixels = square ? 1048576 : 1572864;
  const costs = square
    ? { low: 0.006, medium: 0.053, high: 0.211, auto: 0.211 }
    : { low: 0.005, medium: 0.041, high: 0.165, auto: 0.165 };
  const output = (costs[input.quality] * pixels) / standardPixels;
  // 估算文字以 UTF-8 字节数作为保守上界；图片按16px patch估算，不声称等同实际 token 数。
  const text = (Buffer.byteLength(input.prompt, "utf8") * 5) / 1e6;
  const image =
    (images.reduce(
      (n, i) => n + Math.ceil(i.width / 16) * Math.ceil(i.height / 16),
      0,
    ) *
      8) /
    1e6;
  return Math.max(
    1,
    Math.ceil(
      (output + text + image) * price.groupRatio * price.exchangeRate * 1e6,
    ),
  );
}
export function matchedImageBill(
  rows: any,
  requestId: string,
  price: ImagePrice,
) {
  if (!requestId || !Array.isArray(rows)) return null;
  const matches = rows.filter(
    (r) =>
      r.type === 2 &&
      r.model_name === IMAGE_MODEL &&
      r.request_id === requestId,
  );
  if (matches.length !== 1) return null;
  const r = matches[0];
  let o;
  try {
    o = typeof r.other === "string" ? JSON.parse(r.other) : r.other || {};
  } catch {
    return null;
  }
  if (price.provider === "128api") {
    const groupRatio = price.groupRatios?.[r.group];
    if (
      !Number.isFinite(groupRatio) ||
      (o.group_ratio !== undefined &&
        Math.abs(Number(o.group_ratio) - groupRatio!) > 1e-9) ||
      (o.model_ratio !== undefined &&
        Number(o.model_ratio) !== price.modelRatio) ||
      !Number.isSafeInteger(r.quota) ||
      r.quota < 0
    )
      return null;
    return {
      quota: r.quota,
      units: Math.round(
        (r.quota / price.quotaPerUnit) * price.exchangeRate * 1e6,
      ),
      requestId,
      group: r.group,
      provider: "128api",
    };
  }
  if (
    r.group !== price.group ||
    o.group_ratio !== price.groupRatio ||
    !Number.isSafeInteger(r.quota) ||
    r.quota < 0 ||
    Buffer.from(o.expr_b64 || "", "base64").toString() !== IMAGE_PRICE_EXPR
  )
    return null;
  return {
    quota: r.quota,
    units: Math.round(
      (r.quota / price.quotaPerUnit) * price.exchangeRate * 1e6,
    ),
    requestId,
    group: r.group,
  };
}
