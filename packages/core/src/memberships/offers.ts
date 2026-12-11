import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { z } from "zod";
import { pool, transaction } from "../db";
import { fail } from "../errors";
import type { User } from "../auth";
import {
  DEFAULT_OFFER_DISPLAY,
  type OfferCatalog,
} from "../../../contracts/src/offers";

const displaySchema = z
  .object({
    enabled: z.boolean(),
    autoOpen: z.boolean(),
    contactName: z.string().trim().min(1).max(50),
    phone: z
      .string()
      .trim()
      .regex(/^\+?[\d ()-]{5,25}$/),
    headline: z.string().trim().min(1).max(80),
    description: z.string().trim().min(1).max(600),
  })
  .strict();
const inputSchema = z
  .object({
    display: displaySchema,
    revision: z.number().int().min(0),
    qrDataUrl: z.string().max(2800000).optional(),
  })
  .strict();
export async function offerCatalog(): Promise<OfferCatalog> {
  // One snapshot keeps displayed gifts and plans consistent during admin updates.
  const {
    rows: [row],
  } = await pool()
    .query(`SELECT o.config,o.revision,o.qr_image IS NOT NULL AS custom_qr,
    m.registration_enabled,m.gift_video,m.gift_image,
    (SELECT COALESCE(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'priceFen',p.price_fen,
      'days',p.duration_days,'videos',p.videos,'imageUnlimited',p.image_unlimited)
      ORDER BY p.price_fen,p.duration_days,p.id),'[]'::jsonb)
      FROM membership_plans p WHERE p.active AND p.deleted_at IS NULL) AS plans
    FROM offer_display_settings o CROSS JOIN membership_settings m WHERE o.id=true AND m.id=true`);
  return {
    display: { ...DEFAULT_OFFER_DISPLAY, ...row.config },
    revision: row.revision,
    qrUrl: row.custom_qr
      ? `/api/v1/offers/qr?v=${row.revision}`
      : "/brand/service-wechat.jpg",
    registration: {
      enabled: row.registration_enabled,
      video: row.gift_video,
      image: row.gift_image,
    },
    plans: row.plans,
  };
}
export async function offerQr() {
  const {
    rows: [row],
  } = await pool().query(
    "SELECT qr_image,qr_mime FROM offer_display_settings WHERE id=true",
  );
  if (!row?.qr_image) fail(404, "QR_NOT_FOUND", "二维码尚未配置。");
  return row as { qr_image: Buffer; qr_mime: string };
}
export async function saveOfferDisplay(
  user: User,
  raw: unknown,
  key: string | null,
) {
  if (user.role !== "admin") fail(403, "ADMIN_REQUIRED", "仅管理员可修改。");
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success) fail(400, "INPUT", "请检查联系方式及展示设置。");
  if (!key || !/^[\w-]{16,100}$/.test(key))
    fail(400, "IDEMPOTENCY", "缺少操作标识，请刷新。");
  const a = parsed.data;
  let bytes: Buffer | null = null,
    mime: string | null = null;
  if (a.qrDataUrl) {
    const match =
      /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/]+={0,2})$/.exec(
        a.qrDataUrl,
      );
    if (!match) fail(400, "QR_IMAGE", "二维码请使用 JPG 或 PNG 图片。");
    bytes = Buffer.from(match[2], "base64");
    mime = match[1];
    if (bytes.length > 2 * 1024 * 1024)
      fail(400, "QR_IMAGE", "二维码图片不能超过 2MB。");
    try {
      const meta = await sharp(bytes, {
        limitInputPixels: 16000000,
      }).metadata();
      if (
        !meta.width ||
        !meta.height ||
        meta.width < 100 ||
        meta.height < 100 ||
        meta.width > 4000 ||
        meta.height > 4000 ||
        (meta.pages || 1) > 1 ||
        (mime === "image/png" ? meta.format !== "png" : meta.format !== "jpeg")
      )
        throw Error();
      await sharp(bytes, { limitInputPixels: 16000000 }).stats();
    } catch {
      fail(
        400,
        "QR_IMAGE",
        "请上传完整的 JPG/PNG 二维码，边长 100–4000 像素。",
      );
    }
  }
  const fingerprint = createHash("sha256")
    .update(JSON.stringify(a))
    .digest("hex");
  return transaction(async (db) => {
    const actor = (
      await db.query("SELECT role,status FROM users WHERE id=$1 FOR UPDATE", [
        user.id,
      ])
    ).rows[0];
    if (actor?.role !== "admin" || actor.status !== "active")
      fail(403, "ADMIN_REQUIRED", "管理员权限已失效。");
    const before = (
      await db.query(
        "SELECT config,revision FROM offer_display_settings WHERE id=true FOR UPDATE",
      )
    ).rows[0];
    const old = (
      await db.query(
        "SELECT fingerprint FROM admin_audit WHERE actor_id=$1 AND request_key=$2",
        [user.id, key],
      )
    ).rows[0];
    if (old) {
      if (old.fingerprint !== fingerprint)
        fail(409, "CONFLICT", "操作标识重复。");
      return { ok: true };
    }
    if (before.revision !== a.revision)
      fail(409, "STALE", "设置已被更新，请重新加载后修改。");
    await db.query(
      `UPDATE offer_display_settings SET config=$1,revision=revision+1,
      qr_image=COALESCE($2,qr_image),qr_mime=COALESCE($3,qr_mime),updated_at=now() WHERE id=true`,
      [a.display, bytes, mime],
    );
    await db.query(
      `INSERT INTO admin_audit(id,actor_id,action,details,request_key,fingerprint)
      VALUES($1,$2,'offer_display_updated',$3,$4,$5)`,
      [
        randomUUID(),
        user.id,
        { before: before.config, after: a.display, qrChanged: !!bytes },
        key,
        fingerprint,
      ],
    );
    return { ok: true };
  });
}
