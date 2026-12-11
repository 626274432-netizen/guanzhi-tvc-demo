import path from "node:path";
import fs from "node:fs";
export const root =
  process.env.TVC_ROOT ||
  (process.cwd().endsWith(path.join("apps", "web"))
    ? path.resolve(process.cwd(), "../..")
    : process.cwd());
const envFile = path.join(root, ".env.local");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
export const storageRoot = path.join(root, ".local", "storage");
export const POLICY_VERSION = "2026-09-05.4";
export const ORIGIN = process.env.APP_ORIGIN || "http://127.0.0.1:3210";

export function videoProvider(): "mock" | "minimax-official" | "guanzhi-meta" {
  if (process.env.VIDEO_PROVIDER === "guanzhi-meta") return "guanzhi-meta";
  return process.env.VIDEO_PROVIDER === "minimax-official"
    ? "minimax-official"
    : "mock";
}
export function assertRuntime() {
  if (process.env.TVC_DEMO === "1") {
    const db = new URL(
      process.env.DATABASE_URL || "postgres://invalid/invalid",
    );
    if (
      process.env.APP_ENV !== "development" ||
      ORIGIN !== "http://127.0.0.1:3211" ||
      !["localhost", "127.0.0.1"].includes(db.hostname) ||
      db.pathname !== "/tvc_demo" ||
      !root.endsWith(path.join(".local", "demo-app")) ||
      process.env.VIDEO_PROVIDER !== "mock"
    )
      throw Error("演示版必须使用独立本机目录、3211 端口和 tvc_demo 数据库。");
    return;
  }
  const production = process.env.APP_ENV === "production";
  const local = ["http://127.0.0.1:3210", "http://localhost:3210"].includes(
    ORIGIN,
  );
  let secureOrigin = false;
  try {
    const url = new URL(ORIGIN);
    secureOrigin =
      url.protocol === "https:" &&
      url.origin === ORIGIN &&
      !url.username &&
      !url.password &&
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    /* Invalid origins fail closed. */
  }
  if (
    !(production
      ? secureOrigin
      : process.env.APP_ENV === "development" && local) ||
    !["mock", "minimax-official", "guanzhi-meta"].includes(
      process.env.VIDEO_PROVIDER || "",
    ) ||
    (production && videoProvider() === "mock")
  )
    throw new Error(
      "运行环境或网站域名配置不正确；生产环境必须使用 HTTPS 和真实模型通道。",
    );
  if (
    videoProvider() === "minimax-official" &&
    (!process.env.MINIMAX_API_KEY ||
      process.env.MINIMAX_BASE_URL !== "https://api.minimax.cn" ||
      process.env.MINIMAX_MODEL !== "MiniMax-H3")
  )
    throw new Error("MiniMax 中国区官方配置不完整。");
}
