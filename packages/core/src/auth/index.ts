import { toPoints } from "../points";
import { createHash } from "node:crypto";
import { pool } from "../db";
import { fail } from "../errors";
import { ORIGIN, POLICY_VERSION, assertRuntime } from "../config";
export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export type User = {
  id: string;
  name: string;
  role: "admin" | "user";
  available: number;
  reserved: number;
  isOwner?: boolean;
  realGenerationEnabled?: boolean;
  email?: string;
  username?: string;
};
export function checkOrigin(request: Request) {
  if (request.headers.get("origin") !== ORIGIN)
    fail(403, "ORIGIN_REJECTED", "请求来源不匹配，请从本站工作台操作。");
}
export type SessionScope = "front" | "admin";
export const sessionCookie = (scope: SessionScope) =>
  (process.env.TVC_DEMO === "1" ? "demo_" : "") +
  (scope === "admin" ? "tvc_admin_session" : "tvc_session");
export function sessionHeader(scope: SessionScope, token = "") {
  if (token && !/^[a-f0-9]{64}$/.test(token))
    throw new Error("Invalid session token");
  return `${sessionCookie(scope)}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? 43200 : 0}${ORIGIN.startsWith("https://") ? "; Secure" : ""}`;
}
export async function currentUser(
  request: Request,
  scope: SessionScope = "front",
): Promise<User> {
  assertRuntime();
  const cookie = request.headers.get("cookie") || "";
  const token = cookie
    .split(";")
    .map((x) => x.trim())
    .find((x) => x.startsWith(sessionCookie(scope) + "="))
    ?.slice(sessionCookie(scope).length + 1);
  if (!token || !/^[a-f0-9]{64}$/.test(token))
    fail(401, "AUTH_REQUIRED", "请先登录。");
  const { rows } = await pool().query(
    `SELECT u.id,u.name,u.role,u.email,u.username,u.points_available,u.points_reserved,u.is_owner AS "isOwner",u.real_generation_enabled AS "realGenerationEnabled" FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now() AND u.status='active' AND s.policy_version=$2 AND s.scope=$3 AND ($3='front' OR u.role='admin')`,
    [hash(token), POLICY_VERSION, scope],
  );
  if (!rows[0]) fail(401, "AUTH_REQUIRED", "登录已过期，请重新登录。");
  const { points_available, points_reserved, ...u } = rows[0];
  return {
    ...u,
    available: toPoints(points_available),
    reserved: toPoints(points_reserved),
  };
}
export async function logout(request: Request, scope: SessionScope = "front") {
  const token = (request.headers.get("cookie") || "")
    .split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(sessionCookie(scope) + "="))
    ?.slice(sessionCookie(scope).length + 1);
  if (token)
    await pool().query(
      "DELETE FROM sessions WHERE token_hash=$1 AND scope=$2",
      [hash(token), scope],
    );
}
