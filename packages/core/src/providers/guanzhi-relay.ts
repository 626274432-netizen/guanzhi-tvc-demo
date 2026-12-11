import fs from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import { root } from "../config";
import { ProviderError } from "./minimax-official";
export const RELAY_ORIGIN = "https://www.guanzhiyunchuang.cloud";
export function relayKey() {
  const file = path.join(root, ".local/中转站接入.env");
  if (!fs.existsSync(file))
    throw new ProviderError("KEY_NOT_CONFIGURED", false);
  const c = parseEnv(fs.readFileSync(file, "utf8"));
  if (c.RELAY_BASE_URL?.replace(/\/$/, "") !== RELAY_ORIGIN + "/v1")
    throw new ProviderError("RELAY_CONFIG_INVALID", false);
  if (!c.RELAY_API_KEY) throw new ProviderError("KEY_NOT_CONFIGURED", false);
  return c.RELAY_API_KEY;
}
export async function relayRequest(
  route: string,
  body?: unknown,
  transport: typeof fetch = fetch,
) {
  const key = relayKey();
  let r: Response;
  try {
    r = await transport(RELAY_ORIGIN + route, {
      method: body === undefined ? "GET" : "POST",
      redirect: "error",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(55000),
    });
  } catch {
    throw new ProviderError(
      body === undefined ? "QUERY_UNAVAILABLE" : "SUBMISSION_UNKNOWN",
      body !== undefined,
    );
  }
  const data = await r.json().catch(() => null);
  if (!r.ok) {
    const code = data?.error?.code;
    throw new ProviderError(
      code?.includes("quota")
        ? "RELAY_BALANCE_LOW"
        : r.status === 401
          ? "KEY_REJECTED"
          : r.status === 429
            ? "PROVIDER_RATE_LIMITED"
            : "RELAY_REQUEST_FAILED",
      body !== undefined &&
        ![400, 401, 402, 403, 404, 422, 429].includes(r.status),
      r.status,
    );
  }
  if (!data)
    throw new ProviderError("INVALID_PROVIDER_RESPONSE", body !== undefined);
  return data;
}
