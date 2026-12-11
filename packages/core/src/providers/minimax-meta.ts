import fs from "node:fs/promises";
import path from "node:path";
import { root } from "../config";
import { z } from "zod";
import {
  buildOfficialInput,
  ProviderError,
  type ResolvedImage,
} from "./minimax-official";
import { relayRequest, RELAY_ORIGIN } from "./guanzhi-relay";
import type { GenerationInput } from "../generation/schema";
const idPattern = /^task_[A-Za-z0-9_-]{1,95}$/;
const taskSchema = z.object({
  task_id: z.string().regex(idPattern),
  platform: z.literal("minimax-meta"),
  status: z.enum([
    "NOT_START",
    "SUBMITTED",
    "QUEUED",
    "IN_PROGRESS",
    "SUCCESS",
    "FAILURE",
    "FAILED",
    "CANCELLED",
  ]),
});
export function metaArtifactUrl(raw: string, id: string) {
  const u = new URL(raw);
  if (
    !idPattern.test(id) ||
    u.origin !== RELAY_ORIGIN ||
    u.username ||
    u.password ||
    u.pathname !== `/v1/tasks/${id}/artifacts/video/content`
  )
    throw new ProviderError("OUTPUT_HOST_REJECTED", false);
  return u.toString();
}
type ExpectedUsage = { inputSeconds: number; imageCount: number };
export function metaUsage(rows: unknown, id: string, expected?: ExpectedUsage) {
  if (!Array.isArray(rows))
    throw new ProviderError("RELAY_USAGE_PENDING", false);
  const matches = rows.flatMap((r: any) => {
    try {
      const o = JSON.parse(r.other);
      return r.type === 2 && r.model_name === "MiniMax-H3" && o.task_id === id
        ? [{ r, o }]
        : [];
    } catch {
      return [];
    }
  });
  const bases = matches.filter(
    ({ o }) => o.request_path === "/v1/tasks/minimax-meta",
  );
  const finals = matches.filter(({ o }) => o.actual_quota !== undefined);
  if (
    bases.length !== 1 ||
    finals.length > 1 ||
    matches.length !== bases.length + finals.length
  )
    throw new ProviderError("RELAY_USAGE_PENDING", false);
  const base = bases[0];
  if (!Number.isSafeInteger(base.r.quota) || base.r.quota < 0)
    throw new ProviderError("RELAY_USAGE_INVALID", false);
  const final = finals[0];
  if (
    final &&
    (!Number.isSafeInteger(final.o.actual_quota) ||
      final.o.actual_quota < 0 ||
      !Number.isSafeInteger(final.r.quota) ||
      final.o.pre_consumed_quota !== base.r.quota ||
      final.o.actual_quota !== base.r.quota + final.r.quota)
  )
    throw new ProviderError("RELAY_USAGE_INVALID", false);
  const f = (final || base).o.usage_facts,
    quota = final ? final.o.actual_quota : base.r.quota;
  if (
    !f ||
    !Number.isInteger(f.seconds) ||
    f.seconds < 4 ||
    f.seconds > 15 ||
    !Number.isFinite(f.input_video_seconds) ||
    f.input_video_seconds < 0 ||
    f.input_video_seconds > 15 ||
    !Number.isInteger(f.image_count_after_free) ||
    f.image_count_after_free < 0 ||
    f.image_count_after_free > 4
  )
    throw new ProviderError("RELAY_USAGE_INVALID", false);
  // A multimodal pre-charge can omit reference usage; wait for the final adjustment.
  if (
    !final &&
    expected &&
    (f.input_video_seconds !== expected.inputSeconds ||
      f.image_count_after_free !== Math.max(0, expected.imageCount - 5))
  )
    throw new ProviderError("RELAY_USAGE_PENDING", false);
  return {
    relay_quota: quota,
    output_seconds: f.seconds,
    input_seconds: f.input_video_seconds,
    image_count_after_free: f.image_count_after_free,
  };
}
export class MiniMaxMeta {
  constructor(
    private request: typeof relayRequest = relayRequest,
    private expected?: ExpectedUsage,
    private requireBill = true,
  ) {}
  async submit(
    input: GenerationInput,
    images: ResolvedImage[] = [],
    watermarkSnapshot?: unknown,
  ) {
    const d = await this.request(
      "/v1/tasks/minimax-meta",
      buildOfficialInput(input, images, watermarkSnapshot),
    );
    if (!idPattern.test(d?.task_id) || (d.id && d.id !== d.task_id))
      throw new ProviderError("SUBMISSION_UNKNOWN", true);
    return d.task_id as string;
  }
  async query(id: string) {
    if (!idPattern.test(id)) throw new ProviderError("INVALID_TASK_ID", false);
    const p = taskSchema.safeParse(await this.request("/v1/tasks/" + id));
    if (!p.success || p.data.task_id !== id)
      throw new ProviderError("INVALID_PROVIDER_RESPONSE", false);
    const status = (
      {
        NOT_START: "queued",
        SUBMITTED: "queued",
        QUEUED: "queued",
        IN_PROGRESS: "running",
        SUCCESS: "succeeded",
        FAILURE: "failed",
        FAILED: "failed",
        CANCELLED: "cancelled",
      } as const
    )[p.data.status];
    let content: { url: string } | undefined,
      usage: Record<string, number> | undefined;
    if (status === "succeeded") {
      const a = await this.request(`/v1/tasks/${id}/artifacts`);
      const video = a?.artifacts?.find(
        (v: any) =>
          v.key === "video" &&
          v.type === "video" &&
          v.mime_type === "video/mp4",
      );
      if (a?.task_id !== id || !video?.content_url)
        throw new ProviderError("OUTPUT_NOT_READY", false);
      content = { url: metaArtifactUrl(video.content_url, id) };
      if (!this.requireBill)
        return { id, model: "MiniMax-H3" as const, status, content, usage };
      // 账单接口只保留最近记录；首次取得后持久化，保存重试不依赖远端日志保留期。
      const receipt = path.join(
        root,
        ".local",
        "relay-billing-receipts",
        id + ".json",
      );
      const cached = await fs
        .readFile(receipt, "utf8")
        .then(JSON.parse)
        .catch(() => null);
      if (
        cached?.taskId === id &&
        Number.isSafeInteger(cached.usage?.relay_quota) &&
        cached.usage.relay_quota >= 0
      )
        usage = cached.usage;
      else {
        const logs = await this.request("/api/log/token");
        usage = metaUsage(logs?.data, id, this.expected);
        await fs.mkdir(path.dirname(receipt), { recursive: true, mode: 0o700 });
        await fs.writeFile(
          receipt + ".tmp",
          JSON.stringify({ taskId: id, usage }),
          { mode: 0o600 },
        );
        await fs.rename(receipt + ".tmp", receipt);
      }
    }
    return { id, model: "MiniMax-H3" as const, status, content, usage };
  }
}
