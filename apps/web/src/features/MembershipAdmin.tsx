"use client";
import { useEffect, useRef, useState } from "react";
import { managementApi as api } from "./management-api";
import { UserAccountEditor, UserRecords } from "./UserAccountAdmin";
import UsagePanel from "./UsagePanel";
import OfferDisplayAdmin from "./OfferDisplayAdmin";
import { EntitlementCards } from "./MembershipPanel";
const blank = {
  name: "",
  price: "99",
  days: 30,
  videos: 12,
  imageUnlimited: true,
  active: true,
  id: undefined as string | undefined,
};
const date = (v: string) => new Date(v).toLocaleString("zh-CN");
const localDate = (v: string) =>
  new Date(new Date(v).getTime() - new Date(v).getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
function status(g: any) {
  if (g.revoked_at) return "已停用";
  if (new Date(g.expires_at).getTime() <= Date.now()) return "已到期";
  if (g.video_used >= g.video_total) return "次数用完";
  return "使用中";
}
export default function MembershipAdmin({
  mode = "settings",
}: {
  mode?: "settings" | "users";
}) {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false);
  const [search, setSearch] = useState(""),
    [query, setQuery] = useState(""),
    [page, setPage] = useState(1),
    [userId, setUserId] = useState("");
  const [plan, setPlan] = useState(blank),
    [showEditor, setShowEditor] = useState(false),
    [grantPlan, setGrantPlan] = useState(""),
    [reason, setReason] = useState("");
  const [userTab, setUserTab] = useState<
    "account" | "package" | "logins" | "audit"
  >("account");
  useEffect(() => {
    setUserTab("account");
  }, [userId]);
  const [adjust, setAdjust] = useState<any>(null);
  const [giftCount, setGiftCount] = useState("1"),
    [giftReason, setGiftReason] = useState("");
  const [usageRevision, setUsageRevision] = useState(0);
  const [settings, setSettings] = useState({
    registrationEnabled: true,
    giftVideo: 3,
    giftImage: 10,
  });
  const writing = useRef(false),
    sequence = useRef(0),
    pending = useRef<{ fingerprint: string; key: string } | null>(null);
  const userArea = useRef<HTMLElement>(null),
    planEditor = useRef<HTMLElement>(null),
    adjustArea = useRef<HTMLFormElement>(null);
  async function load() {
    const seq = ++sequence.current;
    setLoading(true);
    try {
      const d = await api(
        `/junbujian/memberships?search=${encodeURIComponent(query)}&page=${page}&userId=${userId}`,
      );
      if (seq !== sequence.current) return;
      setData(d);
      setSettings({
        registrationEnabled: d.settings.registration_enabled,
        giftVideo: d.settings.gift_video,
        giftImage: d.settings.gift_image,
      });
      setGrantPlan((v) =>
        d.plans.some((p: any) => p.id === v && p.active)
          ? v
          : d.plans.find((p: any) => p.active)?.id || "",
      );
    } finally {
      if (seq === sequence.current) setLoading(false);
    }
  }
  useEffect(() => {
    load().catch((e) => setError(e.message));
    return () => {
      sequence.current++;
    };
  }, [query, page, userId]);
  async function save(action: any, endpoint = "/junbujian/memberships") {
    if (writing.current) return false;
    writing.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    const fingerprint = JSON.stringify({ endpoint, action });
    if (pending.current?.fingerprint !== fingerprint)
      pending.current = { fingerprint, key: crypto.randomUUID() };
    try {
      await api(endpoint, {
        method: "POST",
        headers: { "Idempotency-Key": pending.current.key },
        body: JSON.stringify(action),
      });
      await load();
      pending.current = null;
      setUsageRevision((v) => v + 1);
      setNotice("已保存，操作已记录到管理日志。");
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  const u = data?.selectedUser?.id === userId ? data.selectedUser : null;
  const disabled = busy || loading;
  function edit(g: any) {
    setAdjust({
      id: g.id,
      title: g.title,
      revision: g.revision,
      videoUsed: g.video_used,
      videoReserved: g.video_reserved,
      videoAvailable: g.video_total - g.video_used - g.video_reserved,
      imageUnlimited: g.image_total === null,
      expiresAt: localDate(g.expires_at),
      revoked: !!g.revoked_at,
      reason: "",
    });
    requestAnimationFrame(() =>
      adjustArea.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      }),
    );
  }
  if (!data) return <p role="status">{error || "正在读取套餐与用户…"}</p>;
  return (
    <div className="membership-manager">
      <p className="notice">
        {mode === "users"
          ? "选择客户后管理账号资料、邮箱和密码，查看登录及操作记录，也可手动调整套餐和赠送视频条数。"
          : "这里只配置套餐模板与注册规则。为客户开通、调整套餐或赠送视频，请到用户管理。按天计时，1 天＝24 小时。"}
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="email-notice">
          {notice}
        </p>
      )}
      {mode === "users" && (
        <>
          <section className="membership-card">
            <div className="mg-between">
              <h3>用户账号管理</h3>
              <span>共 {data.total} 位用户</span>
            </div>
            <form
              className="membership-search"
              onSubmit={(e) => {
                e.preventDefault();
                setPage(1);
                if (query === search.trim() && page === 1)
                  void load().catch((e) => setError(e.message));
                else setQuery(search.trim());
              }}
            >
              <input
                aria-label="搜索用户"
                placeholder="搜索用户名、邮箱、昵称或完整用户 ID"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                disabled={disabled}
              />
              <button disabled={disabled}>搜索</button>
            </form>
            <div className="membership-table-wrap">
              <table className="membership-table">
                <thead>
                  <tr>
                    <th>用户</th>
                    <th>可用视频 / 占用</th>
                    <th>标准图片 权益</th>
                    <th>套餐概况</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {data.users.map((m: any) => {
                    const gs = m.entitlements.grants.filter(
                      (g: any) =>
                        g.kind === "package" && status(g) === "使用中",
                    );
                    return (
                      <tr
                        key={m.id}
                        className={m.id === userId ? "membership-selected" : ""}
                      >
                        <td>
                          <strong>{m.name}</strong>
                          <small>注册：{date(m.created_at)}</small>
                          <small>
                            最近登录：
                            {m.last_login_at
                              ? date(m.last_login_at)
                              : "暂无记录"}
                          </small>
                          {m.username && (
                            <small>登录用户名：{m.username}</small>
                          )}
                          <small>
                            {m.email || "未绑定邮箱"} ·{" "}
                            {m.status === "active" ? "正常" : "已停用"}
                          </small>
                        </td>
                        <td>
                          {m.entitlements.videoAvailable} 次 /{" "}
                          {m.entitlements.videoReserved} 次
                        </td>
                        <td>
                          {m.entitlements.imageUnlimited
                            ? "套餐全包可用"
                            : `赠送剩余 ${m.entitlements.imageAvailable} 次`}
                        </td>
                        <td>
                          {gs.length ? `${gs.length} 份使用中` : "无使用中套餐"}
                          {gs[0] && (
                            <small>最近到期：{date(gs[0].expires_at)}</small>
                          )}
                        </td>
                        <td>
                          <button
                            disabled={disabled}
                            onClick={() => {
                              setUserId(m.id);
                              setAdjust(null);
                              setReason("");
                              setGiftReason("");
                              setGiftCount("1");
                              requestAnimationFrame(() =>
                                userArea.current?.scrollIntoView({
                                  behavior: "smooth",
                                  block: "start",
                                }),
                              );
                            }}
                          >
                            查看 / 管理
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {!data.users.length && (
                    <tr>
                      <td colSpan={5}>没有匹配用户，请换个邮箱或昵称搜索。</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="membership-actions">
              <button
                disabled={disabled || page <= 1}
                onClick={() => setPage(page - 1)}
              >
                上一页
              </button>
              <span>
                第 {page} / {Math.max(1, Math.ceil(data.total / 20))} 页
              </span>
              <button
                disabled={disabled || page * 20 >= data.total}
                onClick={() => setPage(page + 1)}
              >
                下一页
              </button>
            </div>
          </section>
          <section
            ref={userArea}
            className="membership-card membership-user-detail"
          >
            <div className="mg-between">
              <h3>{u ? `当前管理：${u.name}` : "请选择上方用户"}</h3>
              {u && (
                <button
                  disabled={disabled}
                  onClick={() => void load().catch((e) => setError(e.message))}
                >
                  刷新用户资料
                </button>
              )}
            </div>
            {loading && <p role="status">正在刷新…</p>}
            {!u && !loading && (
              <p className="muted">
                点击“查看 / 管理”，查看账号信息、登录记录或管理套餐。
              </p>
            )}
            {u && (
              <>
                <p>
                  {u.username && <>登录用户名：{u.username} · </>}
                  {u.email || "未绑定邮箱"} ·{" "}
                  {u.status === "active" ? "账号正常" : "账号已停用"} ·
                  生成权限：
                  {u.real_generation_enabled ? "已开启" : "未开启"}
                  <small>用户 ID：{u.id}</small>
                </p>
                <div
                  className="account-tabs"
                  role="tablist"
                  aria-label="用户详情"
                >
                  {(
                    [
                      ["account", "账号信息"],
                      ["package", "套餐与次数"],
                      ["logins", "登录记录"],
                      ["audit", "管理员操作记录"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      role="tab"
                      aria-selected={userTab === id}
                      disabled={disabled}
                      onClick={() => setUserTab(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {userTab === "account" && (
                  <UserAccountEditor
                    key={u.id + ":" + u.account_revision}
                    u={u}
                    disabled={disabled}
                    save={save}
                  />
                )}
                {(userTab === "logins" || userTab === "audit") && (
                  <UserRecords
                    key={u.id + userTab}
                    userId={u.id}
                    kind={userTab}
                    revision={usageRevision}
                  />
                )}
                {userTab === "package" && (
                  <>
                    <EntitlementCards data={u.entitlements} showTable={false} />
                    <form
                      className="membership-card membership-form"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (
                          await save({
                            action: "giftVideo",
                            userId,
                            count: Number(giftCount),
                            reason: giftReason,
                          })
                        ) {
                          setGiftReason("");
                          setGiftCount("1");
                        }
                      }}
                    >
                      <h4>赠送视频条数</h4>
                      <p className="fine">
                        只增加视频次数，不增加图片额度、不延长套餐。永久有效；先用首次注册赠送，再用管理员赠送，最后使用套餐。所有视频规格成功一条扣一次。
                      </p>
                      <div className="membership-edit-grid">
                        <label>
                          本次赠送条数
                          <input
                            type="number"
                            min={1}
                            max={100000}
                            step={1}
                            required
                            disabled={disabled}
                            value={giftCount}
                            onChange={(e) => setGiftCount(e.target.value)}
                          />
                        </label>
                        <label>
                          赠送原因
                          <input
                            required
                            minLength={2}
                            maxLength={300}
                            disabled={disabled}
                            value={giftReason}
                            placeholder="例如：活动赠送或售后补偿"
                            onChange={(e) => setGiftReason(e.target.value)}
                          />
                        </label>
                      </div>
                      <button disabled={disabled}>确认赠送视频</button>
                      <details>
                        <summary>查看视频赠送记录</summary>
                        <div className="membership-table-wrap">
                          <table className="membership-table">
                            <thead>
                              <tr>
                                <th>赠送时间</th>
                                <th>总数 / 已用 / 占用</th>
                                <th>原因</th>
                              </tr>
                            </thead>
                            <tbody>
                              {u.entitlements.grants
                                .filter((g: any) => g.kind === "bonus")
                                .map((g: any) => (
                                  <tr key={g.id}>
                                    <td>{date(g.created_at)}</td>
                                    <td>
                                      {g.video_total} / {g.video_used} /{" "}
                                      {g.video_reserved}
                                    </td>
                                    <td>{g.snapshot.reason}</td>
                                  </tr>
                                ))}
                            </tbody>
                          </table>
                        </div>
                        {!u.entitlements.grants.some(
                          (g: any) => g.kind === "bonus",
                        ) && <p>暂无管理员赠送记录。</p>}
                      </details>
                    </form>
                    <h4>已开通套餐</h4>
                    <div className="membership-grant-grid">
                      {u.entitlements.grants
                        .filter((g: any) => g.kind === "package")
                        .map((g: any) => (
                          <article className="membership-grant" key={g.id}>
                            <div className="mg-between">
                              <strong>{g.title}</strong>
                              <span className="badge">{status(g)}</span>
                            </div>
                            <p className="membership-remaining">
                              {Math.max(
                                0,
                                g.video_total - g.video_used - g.video_reserved,
                              )}{" "}
                              <span>
                                次未使用{!g.valid ? "（当前不可用）" : ""}
                              </span>
                            </p>
                            <p>
                              总计 {g.video_total} · 已用 {g.video_used} · 占用{" "}
                              {g.video_reserved}
                            </p>
                            <p>
                              生效：{date(g.starts_at)}
                              <br />
                              到期：{date(g.expires_at)}
                            </p>
                            <p>
                              标准图片：
                              {g.image_total === null
                                ? "包含全包权益"
                                : "未开启全包权益"}{" "}
                              · 已用 {g.image_used} 次
                            </p>
                            <small>记录：{g.id.slice(0, 8)}</small>
                            <div className="membership-actions">
                              <button
                                disabled={disabled}
                                onClick={() => edit(g)}
                              >
                                调整次数 / 有效期
                              </button>
                              <button
                                disabled={disabled}
                                onClick={() => edit(g)}
                              >
                                {g.revoked_at ? "恢复套餐…" : "移除套餐…"}
                              </button>
                            </div>
                          </article>
                        ))}
                    </div>
                    {!u.entitlements.grants.some(
                      (g: any) => g.kind === "package",
                    ) && (
                      <p className="muted">还没有开通过套餐，可在下方追加。</p>
                    )}
                    {adjust && (
                      <form
                        ref={adjustArea}
                        className="membership-card membership-adjust"
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (
                            await save({
                              action: "adjust",
                              userId,
                              grantId: adjust.id,
                              revision: adjust.revision,
                              videoAvailable: Number(adjust.videoAvailable),
                              imageUnlimited: adjust.imageUnlimited,
                              expiresAt: new Date(
                                adjust.expiresAt,
                              ).toISOString(),
                              reason: adjust.reason,
                            })
                          )
                            setAdjust(null);
                        }}
                      >
                        <fieldset disabled={disabled}>
                          <legend>
                            调整套餐：{adjust.title} · {adjust.id.slice(0, 8)}
                          </legend>
                          <p>
                            已用 {adjust.videoUsed} 次、占用{" "}
                            {adjust.videoReserved}{" "}
                            次保留；填写你希望用户接下来还能使用的次数。
                            {adjust.revoked &&
                              "此套餐已停用，保存调整后仍需点击恢复。"}
                          </p>
                          <div className="membership-edit-grid membership-form">
                            <label>
                              剩余可用视频次数
                              <input
                                type="number"
                                min={0}
                                max={100000}
                                required
                                value={adjust.videoAvailable}
                                onChange={(e) =>
                                  setAdjust({
                                    ...adjust,
                                    videoAvailable: e.target.value,
                                  })
                                }
                              />
                            </label>
                            <label>
                              到期时间
                              <input
                                type="datetime-local"
                                required
                                value={adjust.expiresAt}
                                onChange={(e) =>
                                  setAdjust({
                                    ...adjust,
                                    expiresAt: e.target.value,
                                  })
                                }
                              />
                            </label>
                          </div>
                          <div className="membership-actions">
                            {[7, 30, 90].map((n) => (
                              <button
                                key={n}
                                type="button"
                                onClick={() =>
                                  setAdjust({
                                    ...adjust,
                                    expiresAt: localDate(
                                      new Date(
                                        Math.max(
                                          new Date(adjust.expiresAt).getTime(),
                                          Date.now(),
                                        ) +
                                          n * 86400000,
                                      ).toISOString(),
                                    ),
                                  })
                                }
                              >
                                延长 {n} 天
                              </button>
                            ))}
                          </div>
                          <div className="membership-form">
                            <label className="check">
                              <input
                                type="checkbox"
                                checked={adjust.imageUnlimited}
                                onChange={(e) =>
                                  setAdjust({
                                    ...adjust,
                                    imageUnlimited: e.target.checked,
                                  })
                                }
                              />
                              有效期内且视频未用完时，标准图片 全包
                            </label>
                            <label>
                              调整原因
                              <input
                                required
                                minLength={2}
                                maxLength={300}
                                placeholder="例如：售后补偿、续期或更正额度"
                                value={adjust.reason}
                                onChange={(e) =>
                                  setAdjust({
                                    ...adjust,
                                    reason: e.target.value,
                                  })
                                }
                              />
                            </label>
                          </div>
                          <div className="membership-actions">
                            <button type="submit">保存调整</button>
                            <button
                              type="button"
                              disabled={adjust.reason.trim().length < 2}
                              onClick={async () => {
                                if (
                                  window.confirm(
                                    adjust.revoked
                                      ? "恢复此套餐？到期时间与剩余次数按已保存的设置生效，未保存的修改不会一起提交。"
                                      : "移除后立即停止该套餐受理新任务，历史记录保留，已受理任务继续处理。确认移除？",
                                  ) &&
                                  (await save({
                                    action: adjust.revoked
                                      ? "restore"
                                      : "revoke",
                                    userId,
                                    grantId: adjust.id,
                                    revision: adjust.revision,
                                    reason: adjust.reason,
                                  }))
                                )
                                  setAdjust(null);
                              }}
                            >
                              {adjust.revoked ? "恢复此套餐" : "移除此套餐"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setAdjust(null)}
                            >
                              取消调整
                            </button>
                          </div>
                        </fieldset>
                      </form>
                    )}
                    <details className="membership-card">
                      <summary>全部赠送与历史权益</summary>
                      <EntitlementCards data={u.entitlements} />
                    </details>
                    <form
                      className="membership-card membership-form"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (
                          await save({
                            action: "grant",
                            userId,
                            planId: grantPlan,
                            reason,
                          })
                        )
                          setReason("");
                      }}
                    >
                      <h4>追加新套餐</h4>
                      <label>
                        开通套餐
                        <select
                          value={grantPlan}
                          required
                          disabled={disabled}
                          onChange={(e) => setGrantPlan(e.target.value)}
                        >
                          <option value="">选择已上架套餐</option>
                          {data.plans
                            .filter((p: any) => p.active)
                            .map((p: any) => (
                              <option key={p.id} value={p.id}>
                                {p.name} · {p.duration_days}天 · {p.videos}次
                              </option>
                            ))}
                        </select>
                      </label>
                      <label>
                        操作原因
                        <input
                          value={reason}
                          minLength={2}
                          maxLength={300}
                          required
                          disabled={disabled}
                          placeholder="例如：线下确认，管理员开通"
                          onChange={(e) => setReason(e.target.value)}
                        />
                      </label>
                      <p className="fine">
                        从开通时刻起按天生效，追加套餐单独到期。优先消耗注册赠送和管理员赠送，再消耗最早到期的套餐。
                      </p>
                      <button disabled={disabled || !grantPlan}>
                        为此用户追加套餐
                      </button>
                    </form>
                    <details className="membership-card">
                      <summary>该用户的次数使用记录</summary>
                      <UsagePanel
                        admin
                        userId={u.id}
                        revision={usageRevision}
                      />
                    </details>
                  </>
                )}
              </>
            )}
          </section>
        </>
      )}
      {mode === "settings" && (
        <>
          <OfferDisplayAdmin />
          <section className="membership-card">
            <div className="mg-between">
              <h3>套餐模板管理</h3>
              <button
                disabled={disabled}
                onClick={() => {
                  setPlan(blank);
                  setShowEditor(true);
                }}
              >
                新增套餐
              </button>
            </div>
            <p className="muted">
              下架后不能再为用户开通；删除后从模板列表移除，已有用户权益和历史记录保留。
            </p>
            <div className="membership-grid">
              {data.plans.map((p: any) => (
                <article
                  key={p.id}
                  className="membership-grant"
                  data-testid="plan-card"
                >
                  <div className="mg-between">
                    <strong>{p.name}</strong>
                    <span className="badge">
                      {p.active ? "已上架" : "已下架"}
                    </span>
                  </div>
                  <p>
                    <strong>¥{p.price_fen / 100}</strong> · {p.duration_days} 天
                    · {p.videos} 次视频
                  </p>
                  <p>
                    {p.image_unlimited
                      ? "包含 标准图片 全包权益"
                      : "不包含套餐图片权益"}
                  </p>
                  <small>累计开通 {p.granted_count} 份</small>
                  <div className="membership-actions">
                    <button
                      disabled={disabled}
                      onClick={() => {
                        setPlan({
                          id: p.id,
                          name: p.name,
                          price: String(p.price_fen / 100),
                          days: p.duration_days,
                          videos: p.videos,
                          imageUnlimited: p.image_unlimited,
                          active: p.active,
                        });
                        setShowEditor(true);
                        requestAnimationFrame(() =>
                          planEditor.current?.scrollIntoView({
                            behavior: "smooth",
                            block: "center",
                          }),
                        );
                      }}
                    >
                      编辑套餐
                    </button>
                    <button
                      disabled={disabled}
                      onClick={() =>
                        void save({
                          action: "planStatus",
                          id: p.id,
                          active: !p.active,
                        })
                      }
                    >
                      {p.active ? "下架" : "上架"}
                    </button>
                    <button
                      className="membership-danger"
                      disabled={disabled}
                      onClick={async () => {
                        if (
                          window.confirm(
                            `删除“${p.name}”后将无法继续开通，已开通的 ${p.granted_count} 份权益和历史记录保持不变。确认删除？`,
                          ) &&
                          (await save({ action: "planDelete", id: p.id }))
                        ) {
                          if (plan.id === p.id) {
                            setPlan(blank);
                            setShowEditor(false);
                          }
                        }
                      }}
                    >
                      删除
                    </button>
                  </div>
                </article>
              ))}
            </div>
            {!data.plans.length && <p>暂无套餐模板，请新增套餐。</p>}
            {showEditor && (
              <section
                ref={planEditor}
                className="membership-card membership-adjust"
              >
                <h3>{plan.id ? "编辑套餐" : "新增套餐"}</h3>
                <form
                  className="membership-form"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const { price, ...rest } = plan;
                    if (
                      await save({
                        action: "plan",
                        ...rest,
                        priceFen: Math.round(Number(price) * 100),
                      })
                    ) {
                      setPlan(blank);
                      setShowEditor(false);
                    }
                  }}
                >
                  <fieldset disabled={disabled}>
                    <div className="membership-edit-grid membership-form">
                      <label>
                        名称
                        <input
                          required
                          maxLength={50}
                          value={plan.name}
                          onChange={(e) =>
                            setPlan({ ...plan, name: e.target.value })
                          }
                        />
                      </label>
                      <label>
                        展示价格（元）
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          max={1000000}
                          required
                          value={plan.price}
                          onChange={(e) =>
                            setPlan({ ...plan, price: e.target.value })
                          }
                        />
                      </label>
                      <label>
                        有效期（天）
                        <input
                          type="number"
                          min={1}
                          max={3650}
                          required
                          value={plan.days}
                          onChange={(e) =>
                            setPlan({ ...plan, days: +e.target.value })
                          }
                        />
                      </label>
                      <label>
                        视频次数
                        <input
                          type="number"
                          min={1}
                          max={100000}
                          required
                          value={plan.videos}
                          onChange={(e) =>
                            setPlan({ ...plan, videos: +e.target.value })
                          }
                        />
                      </label>
                    </div>
                    <div className="membership-actions">
                      {[7, 30, 90, 180, 365].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setPlan({ ...plan, days: n })}
                        >
                          {n} 天
                        </button>
                      ))}
                    </div>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={plan.imageUnlimited}
                        onChange={(e) =>
                          setPlan({ ...plan, imageUnlimited: e.target.checked })
                        }
                      />
                      有效期内且视频未用完时，标准图片 全包
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={plan.active}
                        onChange={(e) =>
                          setPlan({ ...plan, active: e.target.checked })
                        }
                      />
                      保存后上架
                    </label>
                    <div className="membership-actions">
                      <button>保存套餐</button>
                      <button
                        type="button"
                        onClick={() => {
                          setPlan(blank);
                          setShowEditor(false);
                        }}
                      >
                        取消编辑
                      </button>
                    </div>
                  </fieldset>
                </form>
              </section>
            )}
          </section>
          <details className="membership-card">
            <summary>邮箱注册与赠送设置</summary>
            <h3>邮箱注册与赠送</h3>
            <p>
              QQ 邮箱：{data.mail.configured ? "已配置" : "未配置"}
              。真实送达以收件情况为准。
            </p>
            <form
              className="membership-form"
              onSubmit={(e) => {
                e.preventDefault();
                void save({ action: "settings", ...settings });
              }}
            >
              <fieldset disabled={disabled}>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={settings.registrationEnabled}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        registrationEnabled: e.target.checked,
                      })
                    }
                  />
                  开放新用户注册
                </label>
                <div className="membership-edit-grid membership-form">
                  <label>
                    首次注册视频次数
                    <input
                      type="number"
                      min={0}
                      max={1000}
                      required
                      value={settings.giftVideo}
                      onChange={(e) =>
                        setSettings({ ...settings, giftVideo: +e.target.value })
                      }
                    />
                  </label>
                  <label>
                    首次注册 标准图片 次数
                    <input
                      type="number"
                      min={0}
                      max={1000}
                      required
                      value={settings.giftImage}
                      onChange={(e) =>
                        setSettings({ ...settings, giftImage: +e.target.value })
                      }
                    />
                  </label>
                </div>
                <p className="fine">
                  赠送永久有效，优先使用；修改仅影响后续首次注册。
                </p>
                <button>保存注册设置</button>
              </fieldset>
            </form>
          </details>
          <details className="membership-card">
            <summary>最近20条验证码发送记录（不记录验证码原文）</summary>
            <div className="membership-table-wrap">
              <table className="membership-table">
                <thead>
                  <tr>
                    <th>用途</th>
                    <th>状态</th>
                    <th>申请时间</th>
                  </tr>
                </thead>
                <tbody>
                  {data.mailEvents.map((e: any) => (
                    <tr key={e.id}>
                      <td>
                        {e.purpose === "register"
                          ? "注册"
                          : e.purpose === "reset"
                            ? "找回密码"
                            : "历史登录验证"}
                      </td>
                      <td>
                        {
                          (
                            {
                              pending: "发送中",
                              sent: "邮件服务器已接收",
                              failed: "发送失败",
                              consumed: "已使用或被新码替代",
                            } as any
                          )[e.state]
                        }
                      </td>
                      <td>{date(e.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </div>
  );
}
