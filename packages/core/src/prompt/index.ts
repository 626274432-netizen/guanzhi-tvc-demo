import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { root } from "../config";
import { hash, type User } from "../auth";
import { pool, transaction } from "../db";
import { AppError, fail } from "../errors";
import { getAsset } from "../storage";
import {
  optimizationSchema,
  parseOptimizationResult,
  platformCost,
} from "./schema";
import {
  callText,
  textModel,
  textIsRelay,
  assertTextReady,
} from "../providers/text-model";
const VERSION = "tvc-h3-inline-7000-2026-09-26";
export async function optimizePrompt(
  user: User,
  body: unknown,
  requestKey: string | null,
) {
  const MODEL = textModel();
  const p = optimizationSchema.safeParse(body);
  if (!p.success)
    fail(
      400,
      "INVALID_INPUT",
      "请填写画面描述，并检查当前模式的素材和生成参数；图生或多参考模式请先添加参考素材。",
    );
  if (!requestKey || !/^[\w-]{16,100}$/.test(requestKey))
    fail(400, "IDEMPOTENCY_REQUIRED", "缺少请求标识，请刷新后重试。");
  assertTextReady();
  const { input, direction, lockedText } = p.data;
  const counters: Record<string, number> = {};
  const labels: Record<string, string> = {
    first_frame: "首帧",
    last_frame: "尾帧",
    reference_image: "图片",
    reference_video: "视频",
    reference_audio: "音频",
  };
  const references = [];
  for (const item of input.assets) {
    const a = await getAsset(user, item.assetId);
    const expected = item.role.includes("video")
      ? "video"
      : item.role.includes("audio")
        ? "audio"
        : "image";
    if (a.media_kind !== expected)
      fail(400, "INVALID_ASSET", "素材类型与用途不匹配。");
    counters[item.role] = (counters[item.role] || 0) + 1;
    references.push({
      label:
        labels[item.role] +
        (item.role.startsWith("reference_") ? ` ${counters[item.role]}` : ""),
      name: a.name,
      durationSeconds: a.duration_ms ? Number(a.duration_ms) / 1000 : null,
    });
  }
  const system = await fs.readFile(
    path.join(root, "skills/tvc-h3-prompt/SKILL.md"),
    "utf8",
  );
  const requestHash = hash(JSON.stringify(p.data));
  const record = await transaction(async (db) => {
    const {
      rows: [account],
    } = await db.query(
      "SELECT status,is_owner,real_generation_enabled FROM users WHERE id=$1 FOR UPDATE",
      [user.id],
    );
    if (
      !account ||
      account.status !== "active" ||
      (!account.is_owner && !account.real_generation_enabled)
    )
      fail(403, "GENERATION_DISABLED", "管理员尚未为此账号开通模型使用权限。");
    const {
      rows: [prior],
    } = await db.query(
      "SELECT * FROM prompt_optimizations WHERE owner_id=$1 AND request_key=$2",
      [user.id, requestKey],
    );
    if (prior) {
      if (prior.request_hash !== requestHash)
        fail(409, "IDEMPOTENCY_CONFLICT", "请求内容已变化，请重新发起优化。");
      if (prior.state === "succeeded")
        return { id: prior.id, result: prior.result };
      fail(
        409,
        "PROMPT_ALREADY_REQUESTED",
        "该请求已提交。请稍后查看结果；若未获得建议，可手动发起一次新优化。",
      );
    }
    const {
      rows: [limits],
    } = await db.query(
      "SELECT count(*) FILTER(WHERE created_at>now()-interval '1 minute')::int AS minute,count(*)::int AS day,count(*) FILTER(WHERE state='running' AND created_at>now()-interval '2 minutes')::int AS active FROM prompt_optimizations WHERE owner_id=$1 AND created_at>now()-interval '1 day'",
      [user.id],
    );
    if (limits.active || limits.minute >= 3 || limits.day >= 30)
      fail(
        429,
        "PROMPT_RATE_LIMIT",
        "优化请求较多，请稍后再试（每分钟 3 次，每天 30 次）。",
      );
    const id = randomUUID();
    await db.query(
      "INSERT INTO prompt_optimizations(id,owner_id,request_key,request_hash,model,skill_version,state) VALUES($1,$2,$3,$4,$5,$6,'running')",
      [id, user.id, requestKey, requestHash, MODEL, VERSION],
    );
    return { id, result: null };
  });
  if (record.result) return record.result;
  try {
    const { response, data } = await callText(
      [
        { role: "system", content: system },
        {
          role: "user",
          content: JSON.stringify({
            original: input.prompt,
            direction,
            lockedText: lockedText.split("\n").filter(Boolean),
            mode: input.mode,
            duration: input.duration,
            ratio: input.ratio,
            resolution: input.resolution,
            references,
          }),
        },
      ],
      textIsRelay() ? 8000 : 4000,
    );
    const code = data?.base_resp?.status_code;
    if (!response.ok || (code !== undefined && code !== 0)) {
      if (
        [1004, 2049, 2013].includes(code) ||
        [401, 403].includes(response.status)
      )
        fail(503, "PROMPT_AUTH", "文字模型权限不可用，请管理员检查配置。");
      if (code === 1008 || response.status === 402)
        fail(503, "PROMPT_BALANCE", "文字模型通道余额不足，请管理员处理。");
      if ([1026, 1027].includes(code))
        fail(
          422,
          "PROMPT_CONTENT",
          "模型内容审核未通过，请调整输入；原稿已保留。",
        );
      fail(502, "PROMPT_UPSTREAM", "优化模型通道暂时不可用，原稿已保留，请稍后手动重试。");
    }
    // 先记上游用量，即使输出截断/格式无效仍可能产生官方费用。
    await pool().query(
      "UPDATE prompt_optimizations SET usage=$2,estimated_cost_yuan=$3,updated_at=now() WHERE id=$1",
      [
        record.id,
        data?.usage ?? null,
        textIsRelay() ? null : platformCost(data?.usage),
      ],
    );
    if (
      data?.choices?.[0]?.finish_reason !== "stop" ||
      data?.input_sensitive ||
      data?.output_sensitive
    )
      fail(502, "PROMPT_INCOMPLETE", "模型未返回完整可用建议，原稿已保留。");
    const result = {
      ...parseOptimizationResult(data.choices[0].message?.content, lockedText, {
        duration: input.duration,
        ratio: input.ratio,
        resolution: input.resolution,
        labels: references.map((x) => x.label),
      }),
      model: MODEL,
      skillVersion: VERSION,
      userPoints: 0,
    };
    await pool().query(
      "UPDATE prompt_optimizations SET state='succeeded',result=$2,updated_at=now() WHERE id=$1",
      [record.id, result],
    );
    return result;
  } catch (e) {
    await pool().query(
      "UPDATE prompt_optimizations SET state='failed',error_code=$2,updated_at=now() WHERE id=$1",
      [record.id, e instanceof AppError ? e.code : "PROMPT_NETWORK"],
    );
    if (e instanceof AppError) throw e;
    fail(
      502,
      "PROMPT_NETWORK",
      "优化连接超时或中断，原稿已保留。未自动重发请求，请稍后手动重试。",
    );
  }
}
export async function promptUsage() {
  const MODEL = textModel();
  const {
    rows: [stats],
  } = await pool().query(
    "SELECT count(*)::int AS requests,count(*) FILTER(WHERE state='succeeded')::int AS succeeded,coalesce(sum((usage->>'prompt_tokens')::bigint),0)::text AS input_tokens,coalesce(sum((usage->>'completion_tokens')::bigint),0)::text AS output_tokens,coalesce(sum(estimated_cost_yuan),0)::text AS estimated_cost_yuan,count(*) FILTER(WHERE estimated_cost_yuan IS NULL)::int AS unpriced FROM prompt_optimizations",
  );
  return { ...stats, model: MODEL, platformPaid: true };
}
