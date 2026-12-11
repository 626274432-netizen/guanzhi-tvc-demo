import { videoProvider } from "../config";
import { relayPricing } from "../points/relay-price";
import { pool } from "../db";
import { User } from "../auth";
import { requireAdmin, pageParams } from "../admin";
import { fail } from "../errors";
import { z } from "zod";
import { PRICE_VERSION, PRICE_SOURCE, POINT_RATES, toPoints } from "../points";
export async function pricing() {
  if (videoProvider() === "guanzhi-meta") {
    const p = await relayPricing(),
      factor = p.groupRatio * p.exchangeRate;
    return {
      version: "guanzhi-meta-2026-09-26",
      provider: "guanzhi-meta",
      rates: { "768P": 0.0123287671 * factor, "2K": 0.0205479452 * factor },
      basePoints: 0.0068493151 * factor,
      imageFreeCount: 5,
      imageExtraPoints: 0.0068493151 * factor,
      audioPoints: 0,
      pointsPerYuan: 1,
      unit: "points",
      source: "https://www.guanzhiyunchuang.cloud/pricing",
      verifiedAt: "2026-09-26",
      realPaymentEnabled: false,
    };
  }
  return {
    version: PRICE_VERSION,
    rates: {
      "768P": toPoints(POINT_RATES["768P"]),
      "2K": toPoints(POINT_RATES["2K"]),
    },
    imageFreeCount: 5,
    imageExtraPoints: 0.2,
    audioPoints: 0,
    pointsPerYuan: 1,
    unit: "points",
    source: PRICE_SOURCE,
    verifiedAt: "2026-09-05",
    realPaymentEnabled: false,
  };
}
export async function usage(user: User, url: URL, admin = false) {
  if (admin) requireAdmin(user);
  const ownerId = admin ? url.searchParams.get("userId") : user.id;
  if (ownerId && !z.uuid().safeParse(ownerId).success)
    fail(400, "INVALID_USER", "用户标识无效。");
  const { page, limit, offset } = pageParams(url),
    params = ownerId ? [ownerId] : [],
    where = ownerId ? "WHERE l.owner_id=$1" : "";
  if (url.searchParams.get("ledger") === "legacy") {
    const union = `SELECT 'task-'||id AS id,owner_id,task_id,event_type,units,NULL::text AS reason,created_at FROM usage_ledger UNION ALL SELECT 'adjust-'||id,owner_id,NULL::uuid,kind,delta,reason,created_at FROM credit_adjustments`;
    const {
      rows: [n],
    } = await pool().query(
      `SELECT count(*)::int total FROM (${union}) l ${where}`,
      params,
    );
    const { rows: entries } = await pool().query(
      `SELECT l.*,u.name AS user_name FROM (${union}) l JOIN users u ON u.id=l.owner_id ${where} ORDER BY l.created_at DESC,l.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset],
    );
    const {
      rows: [balance],
    } = await pool().query(
      `SELECT COALESCE(sum(available),0) AS available,COALESCE(sum(reserved),0) AS reserved FROM users ${ownerId ? "WHERE id=$1" : ""}`,
      params,
    );
    const {
      rows: [spent],
    } = await pool().query(
      `SELECT COALESCE(sum(units),0) AS consumed FROM usage_ledger l ${where ? where + " AND" : "WHERE"} event_type='settle'`,
      params,
    );
    return {
      entries: entries.map((e) => ({ ...e, available_after: null })),
      total: n.total,
      page,
      limit,
      isLegacy: true,
      summary: {
        available: Number(balance.available),
        reserved: Number(balance.reserved),
        consumed: Number(spent.consumed),
      },
      byMode: [],
      legacy: {
        available: Number(balance.available),
        reserved: Number(balance.reserved),
      },
    };
  }
  const {
    rows: [count],
  } = await pool().query(
    `SELECT count(*)::int AS total FROM point_ledger l ${where}`,
    params,
  );
  const { rows } = await pool().query(
    `SELECT l.*,u.name AS user_name,a.name AS actor_name,CASE WHEN l.poster_task_id IS NOT NULL THEN 'poster' ELSE t.request->>'mode' END AS mode,COALESCE(t.provider,pt.model) AS provider,t.billing_snapshot->>'version' AS pricing_version FROM point_ledger l JOIN users u ON u.id=l.owner_id LEFT JOIN users a ON a.id=l.actor_id LEFT JOIN generation_tasks t ON t.id=l.task_id LEFT JOIN poster_tasks pt ON pt.id=l.poster_task_id ${where} ORDER BY l.created_at DESC,l.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset],
  );
  const {
    rows: [s],
  } = await pool().query(
    `SELECT COALESCE(sum(points_available),0) AS available,COALESCE(sum(points_reserved),0) AS reserved FROM users ${ownerId ? "WHERE id=$1" : ""}`,
    params,
  );
  const {
    rows: [c],
  } = await pool().query(
    `SELECT COALESCE(sum(units),0) AS consumed FROM point_ledger l ${where ? where + " AND" : "WHERE"} event_type='settle'`,
    params,
  );
  const { rows: byMode } = await pool().query(
    `SELECT CASE WHEN l.poster_task_id IS NOT NULL THEN 'poster' ELSE t.request->>'mode' END AS mode,count(*)::int AS count,COALESCE(sum(l.units),0) AS units FROM point_ledger l LEFT JOIN generation_tasks t ON t.id=l.task_id ${where ? where + " AND" : "WHERE"} event_type='settle' GROUP BY 1`,
    params,
  );
  const { rows: legacy } = await pool().query(
    `SELECT COALESCE(sum(available),0) AS available,COALESCE(sum(reserved),0) AS reserved FROM users ${ownerId ? "WHERE id=$1" : ""}`,
    params,
  );
  return {
    entries: rows.map((r) => ({
      ...r,
      units: toPoints(r.units),
      available_after: toPoints(r.available_after),
      reserved_after: toPoints(r.reserved_after),
      available_delta: toPoints(r.available_delta),
      reserved_delta: toPoints(r.reserved_delta),
    })),
    total: count.total,
    page,
    limit,
    summary: {
      available: toPoints(s.available),
      reserved: toPoints(s.reserved),
      consumed: toPoints(c.consumed),
    },
    byMode: byMode.map((r) => ({ ...r, points: toPoints(r.units) })),
    legacy: {
      available: Number(legacy[0].available),
      reserved: Number(legacy[0].reserved),
    },
    pointsPerYuan: 1,
  };
}
