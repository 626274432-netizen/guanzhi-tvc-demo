import { fail } from "../errors";
import { RELAY_ORIGIN } from "../providers/guanzhi-relay";
export const META_EXPR =
  'u("resolution") == "768P" ? tier("768P", 0.0068493151 + u("image_count_after_free") * 0.0068493151 + u("input_video_seconds") * 0.0123287671 + u("seconds") * 0.0123287671) : tier("2K", 0.0068493151 + u("image_count_after_free") * 0.0068493151 + u("input_video_seconds") * 0.0205479452 + u("seconds") * 0.0205479452)';
export type RelayPricing = {
  groupRatio: number;
  exchangeRate: number;
  quotaPerUnit: number;
};
let cached: { at: number; value: RelayPricing } | undefined;
export async function relayPricing(): Promise<RelayPricing> {
  if (cached && Date.now() - cached.at < 30000) return cached.value;
  try {
    const [pricing, status] = await Promise.all(
      ["/api/pricing", "/api/status"].map(async (p) => {
        const r = await fetch(RELAY_ORIGIN + p, {
          redirect: "error",
          signal: AbortSignal.timeout(10000),
        });
        if (!r.ok) throw Error();
        return r.json();
      }),
    );
    const model = pricing.data?.find((m: any) => m.model_name === "MiniMax-H3"),
      variant = model?.billing_plugin_variants?.find(
        (p: any) => p.plugin_key === "minimax-meta",
      ),
      s = status.data;
    if (
      variant?.billing_expr !== META_EXPR ||
      model?.enable_groups?.length !== 1 ||
      model.enable_groups[0] !== "vip" ||
      !(pricing.group_ratio?.vip > 0) ||
      s?.quota_display_type !== "USD" ||
      !(s.usd_exchange_rate > 0) ||
      !(s.quota_per_unit > 0)
    )
      throw Error();
    const value = {
      groupRatio: pricing.group_ratio.vip,
      exchangeRate: s.usd_exchange_rate,
      quotaPerUnit: s.quota_per_unit,
    };
    cached = { at: Date.now(), value };
    return value;
  } catch {
    fail(
      503,
      "RELAY_PRICE_UNVERIFIED",
      "中转站价格或分组发生变化，暂不能报价，请管理员核对后再试。",
    );
  }
}
export function metaQuota(
  resolution: string,
  seconds: number,
  inputSeconds: number,
  images: number,
  p: RelayPricing,
) {
  const rate = resolution === "768P" ? 0.0123287671 : 0.0205479452;
  return Math.round(
    (0.0068493151 +
      Math.max(0, images - 5) * 0.0068493151 +
      (seconds + inputSeconds) * rate) *
      p.groupRatio *
      p.quotaPerUnit,
  );
}
export function quotaUnits(quota: number, p: RelayPricing) {
  return Math.round((quota / p.quotaPerUnit) * p.exchangeRate * 1_000_000);
}
