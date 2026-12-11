import { randomUUID, createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { pool, transaction } from "../db";
import { fail } from "../errors";
import type { User } from "../auth";
function requireAdmin(user: User) {
  if (user.role !== "admin") fail(403, "ADMIN_REQUIRED", "仅管理员可访问。");
}
export async function settings(
  db: PoolClient | ReturnType<typeof pool> = pool(),
) {
  return (await db.query("SELECT * FROM membership_settings WHERE id=true"))
    .rows[0];
}
export async function grantSignup(db: PoolClient, owner: string) {
  const s = await settings(db);
  await db.query(
    `INSERT INTO entitlement_grants(id,owner_id,kind,snapshot,title,video_total,image_total)
    VALUES($1,$2,'signup',$3,'首次注册赠送',$4,$5) ON CONFLICT DO NOTHING`,
    [
      randomUUID(),
      owner,
      { video: s.gift_video, image: s.gift_image, expires: false },
      s.gift_video,
      s.gift_image,
    ],
  );
}
export async function entitlementSummary(
  owner: string,
  db: PoolClient | ReturnType<typeof pool> = pool(),
) {
  const { rows } = await db.query(
    `SELECT *, (revoked_at IS NULL AND starts_at<=now() AND (expires_at IS NULL OR expires_at>now())) AS valid
    FROM entitlement_grants WHERE owner_id=$1 ORDER BY CASE WHEN kind='signup' THEN 0 WHEN kind='bonus' THEN 1 ELSE 2 END,expires_at ASC NULLS LAST,created_at,id`,
    [owner],
  );
  const valid = rows.filter((r) => r.valid);
  return {
    videoAvailable: valid.reduce(
      (n, r) => n + r.video_total - r.video_used - r.video_reserved,
      0,
    ),
    videoReserved: rows.reduce((n, r) => n + r.video_reserved, 0),
    imageAvailable: valid
      .filter((r) => r.image_total !== null)
      .reduce((n, r) => n + r.image_total - r.image_used - r.image_reserved, 0),
    imageUnlimited: valid.some(
      (r) =>
        r.kind === "package" &&
        r.image_total === null &&
        r.video_total > r.video_used,
    ),
    grants: rows,
    events: (
      await db.query(
        "SELECT task_id,media,state,updated_at FROM entitlement_reservations WHERE owner_id=$1 ORDER BY updated_at DESC LIMIT 50",
        [owner],
      )
    ).rows,
  };
}
export async function reserveEntitlement(
  db: PoolClient,
  owner: string,
  task: string,
  media: "video" | "image",
) {
  // Always serialize an owner's allocations, including concurrent video and image requests.
  await db.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
  const prior = (
    await db.query("SELECT * FROM entitlement_reservations WHERE task_id=$1", [
      task,
    ])
  ).rows[0];
  if (prior) {
    if (prior.owner_id !== owner || prior.media !== media)
      fail(409, "QUOTA_CONFLICT", "任务额度不匹配。");
    return;
  }
  const { rows } = await db.query(
    `SELECT * FROM entitlement_grants WHERE owner_id=$1 AND revoked_at IS NULL AND starts_at<=now()
    AND (expires_at IS NULL OR expires_at>now()) AND ${media === "video" ? "video_total-video_used-video_reserved>0" : "(image_total-image_used-image_reserved>0 OR (kind='package' AND image_total IS NULL AND video_total>video_used))"}
    ORDER BY CASE WHEN kind='signup' THEN 0 WHEN kind='bonus' THEN 1 ELSE 2 END,expires_at ASC NULLS LAST,created_at,id LIMIT 1 FOR UPDATE`,
    [owner],
  );
  const g = rows[0];
  if (!g)
    fail(
      402,
      "QUOTA_EXHAUSTED",
      media === "video"
        ? "没有可用视频次数，请联系管理员开通套餐。"
        : "赠送图片次数已用完，且没有有效的标准图片套餐权益。",
    );
  await db.query(
    `UPDATE entitlement_grants SET ${media}_reserved=${media}_reserved+1 WHERE id=$1`,
    [g.id],
  );
  await db.query(
    `INSERT INTO entitlement_reservations(task_id,owner_id,grant_id,media,state) VALUES($1,$2,$3,$4,'reserved')`,
    [task, owner, g.id, media],
  );
}
export async function finishEntitlement(
  db: PoolClient,
  owner: string,
  task: string,
  success: boolean,
) {
  await db.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
  const r = (
    await db.query(
      "SELECT * FROM entitlement_reservations WHERE task_id=$1 AND owner_id=$2 FOR UPDATE",
      [task, owner],
    )
  ).rows[0];
  if (!r) fail(409, "QUOTA_MISSING", "任务次数记录缺失，请管理员核对。");
  if (r.state !== "reserved") return;
  const media = r.media === "video" ? "video" : "image";
  await db.query(
    `UPDATE entitlement_grants SET ${media}_reserved=${media}_reserved-1,${media}_used=${media}_used+$2 WHERE id=$1`,
    [r.grant_id, success ? 1 : 0],
  );
  await db.query(
    "UPDATE entitlement_reservations SET state=$2,updated_at=now() WHERE task_id=$1",
    [task, success ? "settled" : "released"],
  );
}
const planSchema = z.object({
  action: z.literal("plan"),
  id: z.uuid().optional(),
  name: z.string().trim().min(1).max(50),
  priceFen: z.number().int().min(0).max(100000000),
  days: z.number().int().min(1).max(3650),
  videos: z.number().int().min(1).max(100000),
  imageUnlimited: z.boolean(),
  active: z.boolean(),
});
const actionSchema = z.discriminatedUnion("action", [
  planSchema,
  z
    .object({
      action: z.literal("giftVideo"),
      userId: z.uuid(),
      count: z.number().int().min(1).max(100000),
      reason: z.string().trim().min(2).max(300),
    })
    .strict(),
  z.object({
    action: z.literal("planStatus"),
    id: z.uuid(),
    active: z.boolean(),
  }),
  z.object({ action: z.literal("planDelete"), id: z.uuid() }),
  z.object({
    action: z.literal("restore"),
    userId: z.uuid(),
    grantId: z.uuid(),
    revision: z.number().int().min(0),
    reason: z.string().trim().min(2).max(300),
  }),
  z.object({
    action: z.literal("settings"),
    registrationEnabled: z.boolean(),
    giftVideo: z.number().int().min(0).max(1000),
    giftImage: z.number().int().min(0).max(1000),
  }),
  z.object({
    action: z.literal("grant"),
    userId: z.uuid(),
    planId: z.uuid(),
    reason: z.string().trim().min(2).max(300),
  }),
  z.object({
    action: z.literal("adjust"),
    userId: z.uuid(),
    grantId: z.uuid(),
    videoAvailable: z.number().int().min(0).max(100000),
    imageUnlimited: z.boolean(),
    revision: z.number().int().min(0),
    expiresAt: z.iso.datetime({ offset: true }),
    reason: z.string().trim().min(2).max(300),
  }),
  z.object({
    action: z.literal("revoke"),
    revision: z.number().int().min(0),
    userId: z.uuid(),
    grantId: z.uuid(),
    reason: z.string().trim().min(2).max(300),
  }),
]);
export async function membershipAdmin(
  user: User,
  search = "",
  page = 1,
  selectedId = "",
) {
  requireAdmin(user);
  page = Math.max(1, Math.min(100000, Math.floor(page) || 1));
  const query = search.trim().slice(0, 100);
  const where =
    "(strpos(lower(name),lower($1))>0 OR strpos(lower(COALESCE(email,'')),lower($1))>0 OR strpos(lower(COALESCE(username,'')),lower($1))>0 OR id::text=$1)";
  const [plans, s, users, count, selected, events] = await Promise.all([
    pool().query(
      "SELECT p.*,(SELECT count(*)::int FROM entitlement_grants g WHERE g.plan_id=p.id) AS granted_count FROM membership_plans p WHERE deleted_at IS NULL ORDER BY duration_days,price_fen",
    ),
    settings(),
    pool().query(
      `SELECT id,name,username,email,email_verified_at,email_verification_method,created_at,last_login_at,admin_note,account_revision,status,role,real_generation_enabled FROM users WHERE ${where} ORDER BY created_at DESC,id LIMIT 20 OFFSET $2`,
      [query, (page - 1) * 20],
    ),
    pool().query(`SELECT count(*)::int n FROM users WHERE ${where}`, [query]),
    z.uuid().safeParse(selectedId).success
      ? pool().query(
          "SELECT id,name,username,email,email_verified_at,email_verification_method,created_at,last_login_at,admin_note,account_revision,status,role,real_generation_enabled FROM users WHERE id=$1",
          [selectedId],
        )
      : Promise.resolve({ rows: [] }),
    pool().query(
      "SELECT id,purpose,state,created_at,expires_at FROM email_challenges ORDER BY created_at DESC LIMIT 20",
    ),
  ]);
  const withRights = async (u: any) => ({
    ...u,
    entitlements: await entitlementSummary(u.id),
  });
  return {
    plans: plans.rows,
    settings: s,
    users: await Promise.all(users.rows.map(withRights)),
    total: count.rows[0].n,
    page,
    pageSize: 20,
    selectedUser: selected.rows[0] ? await withRights(selected.rows[0]) : null,
    mailEvents: events.rows,
  };
}
export async function mutateMembership(
  user: User,
  raw: unknown,
  key: string | null,
) {
  requireAdmin(user);
  const parsed = actionSchema.safeParse(raw);
  if (!parsed.success) fail(400, "INPUT", "请检查套餐或权益设置。");
  if (!key || !/^[\w-]{16,100}$/.test(key))
    fail(400, "IDEMPOTENCY", "缺少操作标识，请刷新。");
  const a = parsed.data,
    fingerprint = createHash("sha256").update(JSON.stringify(a)).digest("hex");
  return transaction(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(7142302)");
    const actor = (
      await db.query("SELECT role,status FROM users WHERE id=$1 FOR UPDATE", [
        user.id,
      ])
    ).rows[0];
    if (actor?.role !== "admin" || actor.status !== "active")
      fail(403, "ADMIN_REQUIRED", "管理员权限已失效。");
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
    let before: any = null,
      target: string | null = null;
    if (a.action === "settings") {
      before = await settings(db);
      await db.query(
        "UPDATE membership_settings SET registration_enabled=$1,gift_video=$2,gift_image=$3 WHERE id=true",
        [a.registrationEnabled, a.giftVideo, a.giftImage],
      );
    } else if (a.action === "plan") {
      before = a.id
        ? (await db.query("SELECT * FROM membership_plans WHERE id=$1", [a.id]))
            .rows[0]
        : null;
      if (a.id && (!before || before.deleted_at))
        fail(404, "PLAN", "套餐不存在或已删除。");
      await db.query(
        `INSERT INTO membership_plans(id,name,price_fen,duration_days,videos,image_unlimited,active) VALUES($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT(id) DO UPDATE SET name=$2,price_fen=$3,duration_days=$4,videos=$5,image_unlimited=$6,active=$7,updated_at=now()`,
        [
          a.id || randomUUID(),
          a.name,
          a.priceFen,
          a.days,
          a.videos,
          a.imageUnlimited,
          a.active,
        ],
      );
    } else if (a.action === "planStatus" || a.action === "planDelete") {
      before = (
        await db.query(
          "SELECT * FROM membership_plans WHERE id=$1 FOR UPDATE",
          [a.id],
        )
      ).rows[0];
      if (!before || before.deleted_at)
        fail(404, "PLAN", "套餐不存在或已删除。");
      if (a.action === "planDelete")
        await db.query(
          "UPDATE membership_plans SET active=false,deleted_at=now(),updated_at=now() WHERE id=$1",
          [a.id],
        );
      else
        await db.query(
          "UPDATE membership_plans SET active=$2,updated_at=now() WHERE id=$1",
          [a.id, a.active],
        );
    } else {
      target = a.userId;
      const u = (
        await db.query("SELECT id,status FROM users WHERE id=$1 FOR UPDATE", [
          target,
        ])
      ).rows[0];
      if (!u) fail(404, "USER", "用户不存在。");
      if (a.action === "giftVideo") {
        await db.query(
          `INSERT INTO entitlement_grants(id,owner_id,kind,snapshot,title,video_total,image_total)
          VALUES($1,$2,'bonus',$3,'管理员赠送视频',$4,0)`,
          [
            randomUUID(),
            target,
            { video: a.count, image: 0, expires: false, reason: a.reason },
            a.count,
          ],
        );
      } else if (a.action === "grant") {
        const p = (
          await db.query(
            "SELECT * FROM membership_plans WHERE id=$1 AND active=true AND deleted_at IS NULL FOR SHARE",
            [a.planId],
          )
        ).rows[0];
        if (!p) fail(400, "PLAN", "套餐不存在或已下架。");
        await db.query(
          `INSERT INTO entitlement_grants(id,owner_id,kind,plan_id,snapshot,title,video_total,image_total,expires_at)
      VALUES($1,$2,'package',$3,$4,$5,$6,$7,now()+($8 * interval '24 hours'))`,
          [
            randomUUID(),
            target,
            p.id,
            p,
            p.name,
            p.videos,
            p.image_unlimited ? null : 0,
            p.duration_days,
          ],
        );
      } else {
        before = (
          await db.query(
            `SELECT * FROM entitlement_grants WHERE id=$1 AND owner_id=$2 AND kind='package' FOR UPDATE`,
            [a.grantId, target],
          )
        ).rows[0];
        if (!before) fail(404, "GRANT", "套餐权益不存在。");
        if (before.revision !== a.revision)
          fail(409, "STALE_GRANT", "该用户套餐已被修改，请刷新后重新操作。");
        if (a.action === "revoke")
          await db.query(
            "UPDATE entitlement_grants SET revoked_at=now(),revision=revision+1 WHERE id=$1",
            [a.grantId],
          );
        else if (a.action === "restore") {
          if (!before.revoked_at) fail(409, "ACTIVE", "套餐未停用，无需恢复。");
          if (new Date(before.expires_at).getTime() <= Date.now())
            fail(400, "EXPIRED", "请先调整到期时间，再恢复套餐。");
          await db.query(
            "UPDATE entitlement_grants SET revoked_at=NULL,revision=revision+1 WHERE id=$1",
            [a.grantId],
          );
        } else {
          const total =
            before.video_used + before.video_reserved + a.videoAvailable;
          if (
            total > 100000 ||
            new Date(a.expiresAt) <= new Date(before.starts_at)
          )
            fail(
              400,
              "LIMIT",
              "视频总次数不能超过十万，到期时间必须晚于生效时间。",
            );
          await db.query(
            "UPDATE entitlement_grants SET video_total=$1,expires_at=$2,image_total=$3,revision=revision+1 WHERE id=$4",
            [
              total,
              a.expiresAt,
              a.imageUnlimited
                ? null
                : before.image_used + before.image_reserved,
              a.grantId,
            ],
          );
        }
      }
    }
    await db.query(
      `INSERT INTO admin_audit(id,actor_id,target_id,action,details,request_key,fingerprint) VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [
        randomUUID(),
        user.id,
        target,
        "membership_" + a.action,
        { before, after: a },
        key,
        fingerprint,
      ],
    );
    return { ok: true };
  });
}

export async function countUsage(user: User, url: URL, admin = false) {
  if (admin) requireAdmin(user);
  const owner = admin ? url.searchParams.get("userId") : user.id;
  if (owner && !z.uuid().safeParse(owner).success)
    fail(400, "USER", "用户标识无效。");
  const page = Math.max(
      1,
      Math.min(100000, Number(url.searchParams.get("page")) || 1),
    ),
    params = owner ? [owner] : [],
    where = owner ? "WHERE r.owner_id=$1" : "";
  const [entries, count, summary] = await Promise.all([
    pool().query(
      `SELECT r.*,u.name,g.title AS source_title,g.kind FROM entitlement_reservations r JOIN users u ON u.id=r.owner_id JOIN entitlement_grants g ON g.id=r.grant_id ${where} ORDER BY r.created_at DESC,r.task_id LIMIT 20 OFFSET $${params.length + 1}`,
      [...params, (page - 1) * 20],
    ),
    pool().query(
      `SELECT count(*)::int n FROM entitlement_reservations r ${where}`,
      params,
    ),
    pool().query(
      `SELECT media,state,count(*)::int n FROM entitlement_reservations r ${where} GROUP BY media,state`,
      params,
    ),
  ]);
  return {
    entries: entries.rows,
    total: count.rows[0].n,
    page,
    summary: summary.rows,
  };
}
