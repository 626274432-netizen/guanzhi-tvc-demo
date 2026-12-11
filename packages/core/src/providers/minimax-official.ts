import { shouldRemoveVisible } from "../watermark/policy";
import { z } from "zod";
import { inputSchema, GenerationInput } from "../generation/schema";
import { POLICY_VERSION } from "../config";
/** 中国区固定官方域名，不接受客户端指定中转地址。 */
export const MINIMAX_ORIGIN = "https://api.minimax.cn";
export class ProviderError extends Error {
  constructor(
    public code: string,
    public uncertain: boolean,
    public httpStatus?: number,
  ) {
    super(code);
    this.name = "ProviderError";
  }
}
export type ResolvedImage = {
  role:
    | "first_frame"
    | "last_frame"
    | "reference_image"
    | "reference_video"
    | "reference_audio";
  dataUrl: string;
};
export function buildOfficialInput(
  input: GenerationInput,
  images: ResolvedImage[] = [],
  watermarkSnapshot?: unknown,
) {
  // 已受理任务保留当时的同意版本；新提交仍由 inputSchema 要求当前版本。
  if (
    !["2026-09-05.2", "2026-09-05.3", POLICY_VERSION].includes(
      input.policyVersion,
    )
  )
    throw new ProviderError("INVALID_POLICY_VERSION", false);
  inputSchema.parse({ ...input, policyVersion: POLICY_VERSION });
  if (
    images.length !== input.assets.length ||
    images.some(
      (image, i) =>
        image.role !== input.assets[i].role ||
        !(
          image.role === "reference_video"
            ? /^data:video\/mp4;base64,[A-Za-z0-9+/]+=*$/
            : image.role === "reference_audio"
              ? /^data:audio\/(mp3|wav);base64,[A-Za-z0-9+/]+=*$/
              : /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/
        ).test(image.dataUrl),
    )
  )
    throw new ProviderError("INVALID_LOCAL_ASSET", false);
  const body = {
    model: "MiniMax-H3",
    content: [
      { type: "text", text: input.prompt },
      ...images.map((i) => {
        const type =
          i.role === "reference_video"
            ? "video_url"
            : i.role === "reference_audio"
              ? "audio_url"
              : "image_url";
        return { type, [type]: { url: i.dataUrl }, role: i.role };
      }),
    ],
    resolution: input.resolution,
    duration: input.duration,
    ratio: input.ratio,
    aigc_watermark: !shouldRemoveVisible(watermarkSnapshot),
  };
  if (Buffer.byteLength(JSON.stringify(body)) > 60 * 1024 * 1024)
    throw new ProviderError("INPUT_TOO_LARGE", false);
  return body;
}
const taskSchema = z.object({
  task: z.object({
    id: z.string().min(1),
    model: z.literal("MiniMax-H3").optional(),
    status: z.enum(["queued", "running", "succeeded", "failed", "cancelled"]),
    content: z.object({ url: z.url() }).nullable().optional(),
    duration: z.number().optional(),
    resolution: z.string().optional(),
    usage: z.record(z.string(), z.number().finite()).nullable().optional(),
  }),
});
export class MiniMaxOfficial {
  constructor(
    private key: string,
    private transport: typeof fetch = fetch,
  ) {
    if (!key) throw new ProviderError("KEY_NOT_CONFIGURED", false);
  }
  private async call(route: string, method: "POST" | "GET", body?: unknown) {
    let response: Response;
    try {
      response = await this.transport(MINIMAX_ORIGIN + route, {
        method,
        headers: {
          Authorization: "Bearer " + this.key,
          "Content-Type": "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(45000),
      });
    } catch {
      throw new ProviderError(
        method === "POST" ? "SUBMISSION_UNKNOWN" : "QUERY_UNAVAILABLE",
        method === "POST",
      );
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new ProviderError(
        (
          {
            401: "KEY_REJECTED",
            402: "PROVIDER_BALANCE_LOW",
            403: "MODEL_ACCESS_DENIED",
            422: "CONTENT_REJECTED",
            429: "PROVIDER_RATE_LIMITED",
            400: "PROVIDER_INVALID_INPUT",
          } as Record<number, string>
        )[response.status] || "PROVIDER_UNAVAILABLE",
        method === "POST" &&
          ![400, 401, 402, 403, 422, 429].includes(response.status),
        response.status,
      );
    }
    let data: unknown;
    try {
      const reader = response.body?.getReader();
      let size = 0;
      const chunks: Uint8Array[] = [];
      if (!reader) throw Error();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 1024 * 1024) {
          await reader.cancel();
          throw Error();
        }
        chunks.push(value);
      }
      data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw new ProviderError("INVALID_PROVIDER_RESPONSE", method === "POST");
    }
    return data;
  }
  async submit(
    input: GenerationInput,
    images: ResolvedImage[] = [],
    watermarkSnapshot?: unknown,
  ) {
    const data = await this.call(
      "/v2/video_generation",
      "POST",
      buildOfficialInput(input, images, watermarkSnapshot),
    );
    const parsed = z
      .object({ task_id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/) })
      .safeParse(data);
    if (!parsed.success) throw new ProviderError("SUBMISSION_UNKNOWN", true);
    return parsed.data.task_id;
  }
  async query(id: string) {
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(id))
      throw new ProviderError("INVALID_TASK_ID", false);
    const parsed = taskSchema.safeParse(
      await this.call("/v2/query/video_generation/" + id, "GET"),
    );
    if (!parsed.success || parsed.data.task.id !== id)
      throw new ProviderError("INVALID_PROVIDER_RESPONSE", false);
    if (
      parsed.data.task.status === "succeeded" &&
      !parsed.data.task.content?.url
    )
      throw new ProviderError("OUTPUT_NOT_READY", false);
    return parsed.data.task;
  }
}
export const providerMessages: Record<string, string> = {
  KEY_NOT_CONFIGURED: "尚未配置 MiniMax API Key。",
  KEY_REJECTED: "MiniMax 密钥无效或已失效，请重新配置。",
  PROVIDER_BALANCE_LOW: "MiniMax 官方账户余额不足，请在官方平台充值。",
  MODEL_ACCESS_DENIED: "账号没有此模型的调用权限，请核对官方 H3 权限。",
  CONTENT_REJECTED: "上游内容审核未通过，请修改内容后重新提交。",
  PROVIDER_RATE_LIMITED:
    "MiniMax 当前请求过多，本次未提交成功，请稍后重新创建。",
  PROVIDER_INVALID_INPUT: "上游参数校验未通过，本次未提交成功。",
  SUBMISSION_UNKNOWN: "提交结果待核对，系统不会自动重复创建付费任务。",
  INVALID_LOCAL_ASSET: "素材无法读取或与任务不匹配。",
  INPUT_TOO_LARGE: "素材编码后超过接口大小限制。",
};
Object.assign(providerMessages, {
  RELAY_CONFIG_INVALID: "中转站地址配置不正确，请管理员核对。",
  RELAY_BALANCE_LOW: "中转站账户额度不足，请管理员充值。",
  RELAY_REQUEST_FAILED: "中转站未受理任务，请管理员检查视频通道与模型权限。",
  RELAY_USAGE_PENDING: "视频已生成，中转站账单尚未就绪，保留原任务等待核对。",
});
