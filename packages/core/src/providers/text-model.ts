import { isDemo, demoText } from "../demo";
import { root } from "../config";
import fs from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import { fail } from "../errors";

/** Server-only configuration. Never expose the returned credential to clients. */
export function textSettings(relayConfig?: Record<string, string>) {
  if (isDemo())
    return {
      provider: "demo",
      model: "本机演示模板",
      base: "http://127.0.0.1:3211",
      key: "demo-only",
    };
  if (process.env.TEXT_PROVIDER !== "guanzhi-relay")
    return {
      provider: "minimax-official",
      model: "MiniMax-M3",
      base: "https://api.minimax.cn/v1",
      key: process.env.MINIMAX_API_KEY || "",
    };
  const file = path.join(root, ".local", "中转站接入.env");
  const config =
    relayConfig ??
    (fs.existsSync(file) ? parseEnv(fs.readFileSync(file, "utf8")) : {});
  const base = (config.RELAY_BASE_URL || "").replace(/\/$/, "");
  if (base !== "https://www.guanzhiyunchuang.cloud/v1")
    fail(503, "RELAY_CONFIG", "云创算力接口地址配置不正确，请管理员检查。");
  return {
    provider: "guanzhi-relay",
    model: "gpt-5.6-sol",
    base,
    key: config.RELAY_API_KEY || "",
  };
}
export function textModel() {
  return textSettings().model;
}
export function textIsRelay() {
  return process.env.TEXT_PROVIDER === "guanzhi-relay";
}
export function assertTextReady() {
  if (!textSettings().key)
    fail(503, "TEXT_KEY_MISSING", "文字模型密钥尚未配置，请管理员处理。");
}
export function textRequestBody(
  messages: unknown[],
  tokens: number,
  settings = textSettings(),
) {
  return {
    model: settings.model,
    stream: false,
    max_completion_tokens: tokens,
    messages,
    ...(settings.provider === "guanzhi-relay"
      ? { response_format: { type: "json_object" } }
      : {
          temperature: 0.2,
          thinking: { type: "disabled" },
          reasoning_split: true,
          service_tier: "standard",
        }),
  };
}
export async function callText(
  messages: unknown[],
  tokens: number,
  transport: typeof fetch = fetch,
  settings = textSettings(),
) {
  if (isDemo()) return demoText(messages);
  if (!settings.key)
    fail(503, "TEXT_KEY_MISSING", "文字模型密钥尚未配置，请管理员处理。");
  const response = await transport(settings.base + "/chat/completions", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(
      settings.provider === "guanzhi-relay" ? 240000 : 120000,
    ),
    headers: {
      Authorization: `Bearer ${settings.key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(textRequestBody(messages, tokens, settings)),
  });
  const data = await response.json().catch(() => null);
  const code = data?.error?.code;
  // New API reports user quota exhaustion as HTTP 403, distinct from permissions.
  if (
    [
      "insufficient_user_quota",
      "insufficient_quota",
      "insufficient_token_quota",
    ].includes(code) ||
    response.status === 402
  )
    fail(
      503,
      "TEXT_BALANCE",
      "模型通道余额不足，请管理员为中转站账户补充额度；你的内容已保留。",
    );
  if ([401, 403].includes(response.status))
    fail(503, "TEXT_AUTH", "文字模型通道认证或模型权限不可用，请管理员检查。");
  if (response.status === 429)
    fail(429, "TEXT_RATE_LIMIT", "文字模型通道繁忙，请稍后重试。原稿已保留。");
  if (!response.ok)
    console.warn("Text model upstream rejected", {
      status: response.status,
      provider: settings.provider,
      model: settings.model,
    });
  return { response, data };
}
