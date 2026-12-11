import { finishEntitlement } from "../memberships";
import { videoProvider } from "../config";
import {
  relayPricing,
  metaQuota,
  quotaUnits,
  type RelayPricing,
} from "./relay-price";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "../db";
import { fail } from "../errors";
import type { GenerationInput } from "../generation/schema";
export const SCALE = 1_000_000;
export const PRICE_VERSION = "minimax-h3-cny-2026-09-05";
export const PRICE_SOURCE =
  "https://platform.minimaxi.com/docs/guides/pricing-paygo";
export const POINT_RATES = { "768P": 500000, "2K": 800000 };
export const toPoints = (units: number | string) => Number(units) / SCALE;
export function toUnits(value: number) {
  if (
    !Number.isFinite(value) ||
    Math.abs(value) > 1_000_000 ||
    Math.abs(value * SCALE - Math.round(value * SCALE)) > 0.0001
  )
    fail(400, "INVALID_POINTS", "积分支持最多 6 位小数，单次不超过 100 万。");
  return Math.round(value * SCALE);
}
export type Snapshot = {
  billingMode?: "counts";
  relayPricing?: RelayPricing;
  version: string;
  model: "MiniMax-H3";
  mode: string;
  resolution: "768P" | "2K";
  currency: "CNY";
  pointsPerYuan: 1;
  scale: number;
  rate: number;
  imageRate: number;
  freeImages: number;
  outputSeconds: number;
  inputVideoMs: number;
  inputSeconds: number;
  imageCount: number;
  audioMs: number;
  totalUnits: number;
  lines: { label: string; quantity: number; unit: string; points: number }[];
  source: string;
  basis: string;
};
export function costBreakdown(
  args: {
    mode: string;
    resolution: "768P" | "2K";
    outputSeconds: number;
    inputVideoMs: number;
    imageCount: number;
    audioMs: number;
  },
  actual?: { outputSeconds: number; inputSeconds: number; imageCount: number },
): Snapshot {
  const rate = POINT_RATES[args.resolution];
  // 预留参考视频向上取整到秒，避免小数时长预留不足；结算使用官方整数 usage。
  const outputSeconds = actual?.outputSeconds ?? args.outputSeconds,
    inputSeconds = actual?.inputSeconds ?? Math.ceil(args.inputVideoMs / 1000),
    imageCount = actual?.imageCount ?? args.imageCount;
  const output = outputSeconds * rate,
    video = inputSeconds * rate,
    images = Math.max(0, imageCount - 5) * 200000;
  return {
    ...args,
    version: PRICE_VERSION,
    model: "MiniMax-H3",
    currency: "CNY",
    pointsPerYuan: 1,
    scale: SCALE,
    rate,
    imageRate: 200000,
    freeImages: 5,
    outputSeconds,
    inputSeconds,
    imageCount,
    totalUnits: output + video + images,
    source: PRICE_SOURCE,
    basis: actual ? "official-usage" : "estimate",
    lines: [
      {
        label: "输出视频",
        quantity: outputSeconds,
        unit: "秒",
        points: toPoints(output),
      },
      {
        label: "参考视频",
        quantity: inputSeconds,
        unit: "计费秒",
        points: toPoints(video),
      },
      {
        label: "图片输入（前 5 张免费）",
        quantity: imageCount,
        unit: "张",
        points: toPoints(images),
      },
      {
        label: "参考音频（免费）",
        quantity: args.audioMs / 1000,
        unit: "秒",
        points: 0,
      },
    ],
  };
}
export async function estimatePoints(
  userId: string,
  input: GenerationInput,
  db: PoolClient | ReturnType<typeof pool> = pool(),
  countsMode = false,
) {
  const ids = input.assets.map((a) => a.assetId);
  const { rows } = await db.query(
    "SELECT id,media_kind,duration_ms,bytes FROM assets WHERE owner_id=$1 AND id=ANY($2::uuid[])",
    [userId, ids],
  );
  if (rows.length !== ids.length)
    fail(400, "INVALID_ASSET", "素材不存在、重复选择或不属于当前用户。");
  let inputVideoMs = 0,
    audioMs = 0,
    imageCount = 0,
    bytes = 0;
  for (const a of input.assets) {
    const row = rows.find((r) => r.id === a.assetId)!;
    const kind =
      a.role === "reference_video"
        ? "video"
        : a.role === "reference_audio"
          ? "audio"
          : "image";
    if (row.media_kind !== kind)
      fail(400, "INVALID_ASSET", "素材类型与用途不匹配。");
    bytes += row.bytes;
    if (kind === "image") imageCount++;
    else {
      if (
        !Number.isInteger(row.duration_ms) ||
        row.duration_ms < 2000 ||
        row.duration_ms > 15000
      )
        fail(400, "INVALID_ASSET", "参考视频和音频必须为 2–15 秒。");
      if (kind === "video") inputVideoMs += row.duration_ms;
      else audioMs += row.duration_ms;
    }
  }
  if (inputVideoMs > 15000 || audioMs > 15000)
    fail(
      400,
      "REFERENCE_DURATION",
      "参考视频总时长和参考音频总时长分别不能超过 15 秒。",
    );
  if (Math.ceil((bytes * 4) / 3) > 58 * 1024 * 1024)
    fail(
      400,
      "REFERENCE_SIZE",
      "本机直传素材合计过大，请压缩素材后重试（编码后不超过 58MB）。",
    );
  const snapshot = costBreakdown({
    mode: input.mode,
    resolution: input.resolution,
    outputSeconds: input.duration,
    inputVideoMs,
    imageCount,
    audioMs,
  });
  if (countsMode)
    return {
      ...snapshot,
      billingMode: "counts" as const,
      version: "counts-v1",
      basis: "successful-generation",
      source: "平台次数权益",
      totalUnits: 1,
      rate: 0,
      imageRate: 0,
      lines: [],
    };
  if (videoProvider() !== "guanzhi-meta") return snapshot;
  const pricing = await relayPricing();
  const rateUsd = input.resolution === "768P" ? 0.0123287671 : 0.0205479452;
  const yuan = (v: number) => v * pricing.groupRatio * pricing.exchangeRate;
  const quota = metaQuota(
    input.resolution,
    input.duration,
    snapshot.inputSeconds,
    imageCount,
    pricing,
  );
  const totalUnits = quotaUnits(quota, pricing);
  return {
    ...snapshot,
    relayPricing: pricing,
    version: "guanzhi-meta-2026-09-26",
    source: "https://www.guanzhiyunchuang.cloud/pricing",
    basis: "relay-estimate",
    rate: Math.round(yuan(rateUsd) * SCALE),
    imageRate: Math.round(yuan(0.0068493151) * SCALE),
    totalUnits,
    lines: [
      {
        label: "每次请求基础费用",
        quantity: 1,
        unit: "次",
        points: yuan(0.0068493151),
      },
      {
        label: "输出视频",
        quantity: input.duration,
        unit: "秒",
        points: yuan(rateUsd * input.duration),
      },
      {
        label: "参考视频",
        quantity: snapshot.inputSeconds,
        unit: "计费秒",
        points: yuan(rateUsd * snapshot.inputSeconds),
      },
      {
        label: "图片输入（前 5 张免费）",
        quantity: imageCount,
        unit: "张",
        points: yuan(Math.max(0, imageCount - 5) * 0.0068493151),
      },
      {
        label: "参考音频（无单独计费项）",
        quantity: audioMs / 1000,
        unit: "秒",
        points: 0,
      },
    ],
  };
}
export function actualCost(
  snapshot: Snapshot,
  usage: Record<string, number> | null,
) {
  if (snapshot.relayPricing) {
    const quota = usage?.relay_quota;
    if (!Number.isSafeInteger(quota) || quota! < 0)
      throw Error("RELAY_USAGE_PENDING");
    const totalUnits = quotaUnits(quota!, snapshot.relayPricing);
    return {
      ...snapshot,
      totalUnits,
      basis: "relay-ledger",
      relayQuota: quota,
      lines: [
        {
          label: "中转站实际账单（按报价汇率折合人民币）",
          quantity: 1,
          unit: "次",
          points: toPoints(totalUnits),
        },
      ],
    };
  }
  const output = usage?.output_seconds,
    input =
      usage?.input_seconds ?? (snapshot.inputVideoMs === 0 ? 0 : undefined),
    images =
      usage?.input_image_count ?? (snapshot.imageCount === 0 ? 0 : undefined);
  if (
    !Number.isInteger(output) ||
    output! < 4 ||
    output! > 15 ||
    !Number.isInteger(input) ||
    input! < 0 ||
    input! > 15 ||
    !Number.isInteger(images) ||
    images! < 0 ||
    images! > 9
  )
    throw new Error("OFFICIAL_USAGE_MISSING");
  // 使用创建时保存的价格，禁止查询期间价格变更改写报价。
  const result = costBreakdown(snapshot, {
    outputSeconds: output!,
    inputSeconds: input!,
    imageCount: images!,
  });
  result.rate = snapshot.rate;
  result.imageRate = snapshot.imageRate;
  result.freeImages = snapshot.freeImages;
  result.version = snapshot.version;
  result.totalUnits =
    (output! + input!) * snapshot.rate +
    Math.max(0, images! - snapshot.freeImages) * snapshot.imageRate;
  result.lines[0].points = toPoints(output! * snapshot.rate);
  result.lines[1].points = toPoints(input! * snapshot.rate);
  result.lines[2].points = toPoints(
    Math.max(0, images! - snapshot.freeImages) * snapshot.imageRate,
  );
  return result;
}
export async function movePoints(
  db: PoolClient,
  args: {
    ownerId: string;
    taskId?: string;
    posterTaskId?: string;
    actorId?: string;
    event: "grant" | "adjustment" | "reserve" | "settle" | "release";
    units: number;
    availableDelta: number;
    reservedDelta: number;
    reason: string;
    details?: unknown;
  },
) {
  const {
    rows: [u],
  } = await db.query(
    "SELECT points_available,points_reserved FROM users WHERE id=$1 FOR UPDATE",
    [args.ownerId],
  );
  if (!u) fail(404, "NOT_FOUND", "用户不存在。");
  if (
    args.posterTaskId &&
    (
      await db.query(
        "SELECT 1 FROM point_ledger WHERE poster_task_id=$1 AND event_type=$2",
        [args.posterTaskId, args.event],
      )
    ).rowCount
  )
    return;
  if (
    args.taskId &&
    (
      await db.query(
        "SELECT 1 FROM point_ledger WHERE task_id=$1 AND event_type=$2",
        [args.taskId, args.event],
      )
    ).rowCount
  )
    return;
  const available = Number(u.points_available) + args.availableDelta,
    reserved = Number(u.points_reserved) + args.reservedDelta;
  if (
    !Number.isSafeInteger(available) ||
    !Number.isSafeInteger(reserved) ||
    reserved < 0 ||
    Math.abs(available) > 1e14
  )
    fail(409, "POINT_RANGE", "积分余额超出范围。");
  if (args.event === "reserve" && available < 0)
    fail(402, "POINTS_INSUFFICIENT", "可用积分不足，请联系管理员分配积分。");
  if (args.event === "adjustment" && args.availableDelta < 0 && available < 0)
    fail(409, "POINT_RANGE", "不能扣除已冻结或超出可用余额的积分。");
  await db.query(
    "UPDATE users SET points_available=$1,points_reserved=$2 WHERE id=$3",
    [available, reserved, args.ownerId],
  );
  await db.query(
    "INSERT INTO point_ledger(id,owner_id,task_id,actor_id,event_type,units,available_delta,reserved_delta,available_after,reserved_after,reason,details,poster_task_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
    [
      randomUUID(),
      args.ownerId,
      args.taskId || null,
      args.actorId || null,
      args.event,
      args.units,
      args.availableDelta,
      args.reservedDelta,
      available,
      reserved,
      args.reason,
      args.details || {},
      args.posterTaskId || null,
    ],
  );
}
export async function settlePoints(
  db: PoolClient,
  t: any,
  usage: Record<string, number> | null,
  isMock = false,
) {
  const s = t.billing_snapshot as Snapshot;
  if (s.billingMode === "counts") {
    await finishEntitlement(db, t.owner_id, t.id, true);
    await db.query(
      "UPDATE generation_tasks SET settled_point_units=0,settlement_detail=$1 WHERE id=$2",
      [{ billingMode: "counts", videoCount: 1 }, t.id],
    );
    return;
  }
  const actual = isMock
    ? { ...s, basis: "mock-estimate" }
    : actualCost(s, usage);
  await movePoints(db, {
    ownerId: t.owner_id,
    taskId: t.id,
    event: "settle",
    units: actual.totalUnits,
    availableDelta: s.totalUnits - actual.totalUnits,
    reservedDelta: -s.totalUnits,
    reason: isMock
      ? "模拟任务积分结算（非官方消费）"
      : s.relayPricing
        ? "按中转站实际账单与报价汇率结算"
        : "按官方用量与报价快照结算",
    details: actual,
  });
  await db.query(
    "UPDATE generation_tasks SET settled_point_units=$1,settlement_detail=$2 WHERE id=$3",
    [actual.totalUnits, actual, t.id],
  );
}
export async function releasePoints(db: PoolClient, t: any) {
  if (t.billing_snapshot.billingMode === "counts") {
    await finishEntitlement(db, t.owner_id, t.id, false);
    return;
  }
  const units = t.billing_snapshot.totalUnits;
  await movePoints(db, {
    ownerId: t.owner_id,
    taskId: t.id,
    event: "release",
    units,
    availableDelta: units,
    reservedDelta: -units,
    reason: "任务未完成，退回预留积分",
  });
}
