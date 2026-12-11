"use client";
import { useEffect, useState } from "react";
import { AccountAvatar } from "./AccountMenu";
import { managementApi as api } from "./management-api";
import { EntitlementCards } from "./MembershipPanel";
import OffersDialog from "./OffersDialog";
const date = (v: string | null) =>
  v ? new Date(v).toLocaleString("zh-CN") : "暂无记录";
export default function AccountPanel({
  onSaved,
}: {
  onSaved: () => Promise<void>;
}) {
  const [profile, setProfile] = useState<any>(null),
    [ent, setEnt] = useState<any>(null),
    [name, setName] = useState(""),
    [avatar, setAvatar] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [old, setOld] = useState(""),
    [password, setPassword] = useState(""),
    [confirm, setConfirm] = useState("");
  async function load() {
    const [p, e] = await Promise.all([api("/account"), api("/memberships")]);
    setProfile(p);
    setName(p.name);
    setEnt(e);
  }
  useEffect(() => {
    void load().catch((e) => setError(e.message));
    const t = setInterval(() => {
      void api("/memberships")
        .then(setEnt)
        .catch(() => {});
    }, 5000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="personal-center">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="email-notice" role="status">
          {notice}
        </p>
      )}
      {!profile ? (
        <p>正在读取个人资料…</p>
      ) : (
        <>
          <section className="personal-card">
            <div className="personal-heading">
              <div>
                <span className="eyebrow">YOUR PROFILE</span>
                <h2>基本资料</h2>
              </div>
              <span className="badge">
                {profile.role === "admin" ? "管理员" : "创作者"}
              </span>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (busy) return;
                setBusy(true);
                setError("");
                setNotice("");
                try {
                  const p = await api("/account/profile", {
                    method: "POST",
                    body: JSON.stringify({
                      name,
                      revision: profile.revision,
                      ...(avatar !== undefined ? { avatar } : {}),
                    }),
                  });
                  setProfile(p);
                  setName(p.name);
                  setAvatar(undefined);
                  setNotice("个人资料已保存。");
                  await onSaved();
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <div className="personal-avatar-row">
                {avatar ? (
                  <span className="account-avatar">
                    <img src={avatar} alt="新头像预览" />
                  </span>
                ) : (
                  <AccountAvatar
                    user={
                      avatar === null
                        ? { ...profile, hasAvatar: false }
                        : profile
                    }
                  />
                )}
                <div>
                  <label className="avatar-upload">
                    更换头像
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      disabled={busy}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (!file) return;
                        setError("");
                        if (
                          file.size > 2 * 1024 * 1024 ||
                          !["image/jpeg", "image/png", "image/webp"].includes(
                            file.type,
                          )
                        ) {
                          setError("请选择2MB以内的 JPG、PNG 或 WebP 图片。");
                          return;
                        }
                        const reader = new FileReader();
                        reader.onload = () => setAvatar(String(reader.result));
                        reader.onerror = () =>
                          setError("头像读取失败，请重试。");
                        reader.readAsDataURL(file);
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="personal-text-button"
                    disabled={busy}
                    onClick={() => setAvatar(null)}
                  >
                    使用默认头像
                  </button>
                  <small>JPG / PNG / WebP · 最大 2MB，保存后生效</small>
                </div>
              </div>
              <label htmlFor="nickname">昵称</label>
              <input
                id="nickname"
                value={name}
                maxLength={50}
                required
                disabled={busy}
                onChange={(e) => setName(e.target.value)}
              />
              <dl className="personal-facts">
                <div>
                  <dt>登录用户名</dt>
                  <dd>{profile.username || "尚未设置"}</dd>
                </div>
                <div>
                  <dt>绑定邮箱</dt>
                  <dd>
                    {profile.email || "暂未绑定"}
                    <small>
                      {profile.emailVerifiedAt
                        ? "已验证"
                        : "如需帮助，请联系管理员"}
                    </small>
                  </dd>
                </div>
                <div>
                  <dt>注册时间</dt>
                  <dd>{date(profile.createdAt)}</dd>
                </div>
                <div>
                  <dt>最近登录</dt>
                  <dd>{date(profile.lastLoginAt)}</dd>
                </div>
              </dl>
              <button className="primary" disabled={busy || !name.trim()}>
                {busy ? "正在保存…" : "保存个人资料"}
              </button>
            </form>
          </section>
          <section className="personal-card" id="security">
            <div className="personal-heading">
              <div>
                <span className="eyebrow">ACCOUNT SECURITY</span>
                <h2>账号安全</h2>
              </div>
            </div>
            <p>密码状态：{profile.hasPassword ? "已设置" : "尚未设置"}</p>
            <p className="muted">
              修改成功后，所有设备将退出登录，请使用新密码重新登录。
              {profile.role === "admin" && "管理员前台、后台密码同步更新。"}
            </p>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (busy) return;
                setError("");
                setNotice("");
                if (password !== confirm) {
                  setError("两次输入的新密码不一致。");
                  return;
                }
                setBusy(true);
                try {
                  await api("/account/password", {
                    method: "POST",
                    body: JSON.stringify({
                      currentPassword: old,
                      password,
                      passwordConfirm: confirm,
                    }),
                  });
                  setOld("");
                  setPassword("");
                  setConfirm("");
                  setNotice("密码已修改，请使用新密码登录。");
                  location.href = "/login";
                } catch (e) {
                  setError((e as Error).message);
                  setBusy(false);
                }
              }}
            >
              <label htmlFor="current-password">当前密码</label>
              <input
                id="current-password"
                type="password"
                autoComplete="current-password"
                value={old}
                required
                maxLength={128}
                disabled={busy}
                onChange={(e) => setOld(e.target.value)}
              />
              <div className="personal-password-grid">
                <div>
                  <label htmlFor="new-password">新密码</label>
                  <input
                    id="new-password"
                    type="password"
                    autoComplete="new-password"
                    value={password}
                    minLength={8}
                    maxLength={128}
                    required
                    placeholder="至少8位，包含字母和数字"
                    disabled={busy}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="confirm-password">确认新密码</label>
                  <input
                    id="confirm-password"
                    type="password"
                    autoComplete="new-password"
                    value={confirm}
                    minLength={8}
                    maxLength={128}
                    required
                    disabled={busy}
                    onChange={(e) => setConfirm(e.target.value)}
                  />
                </div>
              </div>
              <button
                className="primary"
                disabled={busy || !profile.hasPassword}
              >
                {busy ? "正在处理…" : "修改密码并重新登录"}
              </button>
              <p className="muted">
                忘记当前密码？请退出登录后，通过登录页的“找回密码”进行邮箱验证。
              </p>
            </form>
          </section>
          <section className="personal-card personal-entitlements">
            <div className="personal-heading">
              <div>
                <span className="eyebrow">YOUR MEMBERSHIP</span>
                <h2>我的权益</h2>
              </div>
              <OffersDialog label="查看套餐 / 联系开通" />
            </div>
            {ent && <EntitlementCards data={ent} showTable={false} />}
            <a className="personal-detail-link" href="/billing">
              查看全部套餐、赠送和使用记录 →
            </a>
          </section>
        </>
      )}
    </div>
  );
}
