import { z } from "zod";
import { VIDEO_PROMPT_MAX_LENGTH } from "../../../contracts/src/prompt";
import { inputSchema } from "../generation/schema";
import { fail } from "../errors";
export const optimizationSchema = z
  .object({
    // 文字优化不创建视频任务，不要求视频生成的权属勾选。
    input: z
      .object({ ...inputSchema.shape, rightsConfirmed: z.boolean() })
      .strict()
      .superRefine((value, ctx) => {
        // 复用模式/素材校验，不把生成视频的确认条件套到文字编辑上。
        // 仅校验副本，实际请求中的确认状态保持原值。
        const checked = inputSchema.safeParse({
          ...value,
          rightsConfirmed: true,
        });
        if (!checked.success)
          for (const issue of checked.error.issues)
            ctx.addIssue({
              code: "custom",
              path: issue.path,
              message: issue.message,
            });
      }),
    direction: z.string().trim().max(500).default(""),
    lockedText: z.string().trim().max(500).default(""),
  })
  .strict();
export const resultSchema = z
  .object({
    goal: z.string().trim().min(1).max(100),
    visual: z.string().trim().min(1).max(250),
    references: z
      .array(
        z
          .object({
            label: z.string().max(20),
            purpose: z.string().trim().min(1).max(100),
          })
          .strict(),
      )
      .max(15),
    shots: z
      .array(
        z
          .object({
            start: z.number().min(0).max(15),
            end: z.number().min(0).max(15),
            description: z.string().trim().min(1).max(300),
          })
          .strict(),
      )
      .min(1)
      .max(6),
    sound: z.string().trim().min(1).max(200),
    constraints: z.string().trim().min(1).max(200),
    changes: z.array(z.string().max(240)).min(1).max(4),
    warnings: z.array(z.string().max(240)).max(4),
  })
  .strict();
export function parseOptimizationResult(
  content: unknown,
  lockedText: string,
  context: {
    duration: number;
    ratio: string;
    resolution: string;
    labels: string[];
  },
) {
  if (typeof content !== "string")
    fail(502, "PROMPT_INVALID_OUTPUT", "模型未返回有效建议，原稿已保留。");
  const clean = content
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .trim()
    .replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, "$1");
  let value: unknown;
  try {
    value = JSON.parse(clean);
  } catch {
    fail(
      502,
      "PROMPT_INVALID_OUTPUT",
      "模型返回格式异常，原稿已保留，请稍后重新优化。",
    );
  }
  const parsed = resultSchema.safeParse(value);
  if (!parsed.success || /<\/?think>/i.test(JSON.stringify(parsed.data)))
    fail(
      502,
      "PROMPT_INVALID_OUTPUT",
      "建议结构或长度不符合要求，原稿已保留。",
    );
  const d = parsed.data;
  let end = 0;
  for (const shot of d.shots) {
    if (shot.start !== end || shot.end <= shot.start)
      fail(
        502,
        "PROMPT_TIMELINE",
        "建议的镜头时间不连续，已拦截，请重新优化。",
      );
    end = shot.end;
  }
  if (end !== context.duration)
    fail(
      502,
      "PROMPT_TIMELINE",
      "建议总时长与所选时长不符，已拦截，请重新优化。",
    );
  if (
    JSON.stringify(d.references.map((x) => x.label)) !==
    JSON.stringify(context.labels)
  )
    fail(
      502,
      "PROMPT_REFERENCES",
      "建议的素材编号与当前素材不一致，已拦截，请重新优化。",
    );
  const prompt = [
    `【TVC 目标】${context.duration} 秒 · ${context.ratio === "adaptive" ? "比例跟随图片" : context.ratio} · ${context.resolution}\n${d.goal}`,
    `【画面与产品】\n${d.visual}`,
    ...(d.references.length
      ? [
          `【参考用途】\n${d.references.map((x) => `${x.label}：${x.purpose}`).join("\n")}`,
        ]
      : []),
    `【镜头时间线】\n${d.shots.map((x) => `${x.start}–${x.end} 秒：${x.description}`).join("\n")}`,
    `【声音与文字】\n${d.sound}`,
    `【保持与限制】\n${d.constraints}`,
  ].join("\n\n");
  if (prompt.length > VIDEO_PROMPT_MAX_LENGTH)
    fail(
      502,
      "PROMPT_INVALID_OUTPUT",
      `优化建议超过 ${VIDEO_PROMPT_MAX_LENGTH} 字符，原稿已保留，请简化要求后再试。`,
    );
  if (
    lockedText
      .split("\n")
      .map((x) => x.trim())
      .filter(Boolean)
      .some((x) => !prompt.includes(x))
  )
    fail(
      502,
      "PROMPT_LOCK_MISSING",
      "模型未完整保留锁定文字，已拦截建议，原稿未变。",
    );
  return { prompt, changes: d.changes, warnings: d.warnings };
}
export function platformCost(usage: any): number | null {
  const p = usage?.prompt_tokens,
    c = usage?.completion_tokens,
    cached = usage?.prompt_tokens_details?.cached_tokens ?? 0;
  if (
    ![p, c, cached].every((x) => Number.isSafeInteger(x) && x >= 0) ||
    cached > p
  )
    return null;
  return (
    Math.round(((p - cached) * 2.1 + cached * 0.42 + c * 8.4) * 100) / 100000000
  );
}
