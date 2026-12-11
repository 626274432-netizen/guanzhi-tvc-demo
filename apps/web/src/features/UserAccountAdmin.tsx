"use client";
import { useEffect, useRef, useState } from "react";
import { managementApi as api } from "./management-api";
export const accountActionNames: Record<string, string> = {
  account_profile: "修改账号资料",
  account_email: "更换绑定邮箱",
  account_password: "重置用户密码",
  account_logout: "强制退出登录",
  status: "停用或恢复账号",
  generationAccess: "修改生成权限",
  membership_grant: "开通套餐",
  membership_giftVideo: "赠送视频条数",
  membership_adjust: "调整套餐",
  membership_revoke: "移除套餐",
  membership_restore: "恢复套餐",
};
const when = (v: string | null) =>
  v ? new Date(v).toLocaleString("zh-CN") : "暂无记录";
export function AccountAuditDetails({ entry: e }: { entry: any }) {
  const d = e.details;
  const fields: Record<string, string> = {
    username: "用户名",
    name: "显示名称",
    note: "管理员备注",
    email: "邮箱",
    verification: "邮箱核验方式",
    video_total: "视频总次数",
    expires_at: "到期时间",
    title: "套餐名称",
  };
  const value = (k: string, v: any) =>
    v == null
      ? "未设置"
      : k === "expires_at"
        ? when(v)
        : k === "verification"
          ? v === "admin"
            ? "管理员核验"
            : "邮箱验证码验证"
          : String(v);
  return (
    <>
      <div>{d.reason || d.after?.reason || "未填写原因"}</div>
      {d.summary && <small>{d.summary}</small>}
      {d.to && (
        <small>
          {d.from === "active" ? "正常" : "停用"} →{" "}
          {d.to === "active" ? "正常" : "停用"}
        </small>
      )}
      {"realGenerationEnabled" in d && (
        <small>生成权限：{d.realGenerationEnabled ? "开启" : "关闭"}</small>
      )}
      {Object.entries(fields).map(([k, label]) =>
        d.before && d.after && k in d.after && d.before[k] !== d.after[k] ? (
          <small key={k}>
            {label}：{value(k, d.before[k])} → {value(k, d.after[k])}
          </small>
        ) : null,
      )}
      {e.action.startsWith("membership_") && (
        <details>
          <summary>查看权益变更记录</summary>
          <pre className="account-audit-json">{JSON.stringify(d, null, 2)}</pre>
        </details>
      )}
    </>
  );
}
export function UserRecords({
  userId,
  kind,
  revision,
}: {
  userId: string;
  kind: "logins" | "audit";
  revision: number;
}) {
  const [page, setPage] = useState(1),
    [data, setData] = useState<any>(null),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setData(null);
    setError("");
    api(`/junbujian/users/${userId}/records?kind=${kind}&page=${page}`)
      .then((d) => {
        if (active) setData(d);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [userId, kind, page, revision]);
  return (
    <section className="membership-card">
      <h4>{kind === "logins" ? "成功登录记录" : "管理员操作记录"}</h4>
      <p className="fine">
        {kind === "logins"
          ? "从本次功能启用起记录成功登录，首次注册自动进入也会记录。旧登录历史不补造。"
          : "记录操作时间、经办管理员、变更内容和原因；不记录密码、验证码或会话凭据。"}
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!data && !error ? (
        <p role="status">读取记录中…</p>
      ) : (
        data && (
          <>
            <div className="mg-table-wrap">
              <table className="mg-table">
                <thead>
                  <tr>
                    <th>时间</th>
                    <th>{kind === "logins" ? "登录账号" : "经办人 / 操作"}</th>
                    <th>{kind === "logins" ? "登录方式" : "原因与变更"}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.entries.map((e: any) => (
                    <tr key={e.id}>
                      <td>{when(e.created_at)}</td>
                      <td>
                        {kind === "logins" ? (
                          e.username
                        ) : (
                          <>
                            {e.actor_name}
                            <small>
                              {accountActionNames[e.action] || e.action}
                            </small>
                          </>
                        )}
                      </td>
                      <td>
                        {kind === "logins" ? (
                          e.method === "register" ? (
                            "注册成功后登录"
                          ) : (
                            "用户名和密码登录"
                          )
                        ) : (
                          <AccountAuditDetails entry={e} />
                        )}
                      </td>
                    </tr>
                  ))}
                  {!data.entries.length && (
                    <tr>
                      <td colSpan={3}>暂无记录</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="membership-actions">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                上一页
              </button>
              <span>
                第 {page} 页 · 共 {data.total} 条
              </span>
              <button
                disabled={page * 20 >= data.total}
                onClick={() => setPage((p) => p + 1)}
              >
                下一页
              </button>
            </div>
          </>
        )
      )}
    </section>
  );
}
export function UserAccountEditor({
  u,
  disabled,
  save,
}: {
  u: any;
  disabled: boolean;
  save: (a: any, endpoint?: string) => Promise<boolean>;
}) {
  const [username, setUsername] = useState(u.username || ""),
    [name, setName] = useState(u.name),
    [note, setNote] = useState(u.admin_note || ""),
    [reason, setReason] = useState("");
  const [email, setEmail] = useState(""),
    [identity, setIdentity] = useState(false),
    [emailReason, setEmailReason] = useState("");
  const [password, setPassword] = useState(""),
    [confirm, setConfirm] = useState(""),
    [passwordReason, setPasswordReason] = useState("");
  const [accountReason, setAccountReason] = useState(""),
    [localError, setLocalError] = useState(""),
    [accountError, setAccountError] = useState("");
  const accountReasonInput = useRef<HTMLInputElement>(null);
  function validateAccountReason() {
    if (accountReason.trim().length < 3) {
      setAccountError(
        "请先填写至少 3 个字的账号操作原因，例如：客户申请停用。",
      );
      accountReasonInput.current?.focus();
      return false;
    }
    setAccountError("");
    return true;
  }
  const locked = useRef(false);
  async function act(action: any) {
    if (locked.current) return false;
    locked.current = true;
    try {
      return await save(
        { ...action, revision: u.account_revision },
        `/junbujian/users/${u.id}/account`,
      );
    } finally {
      locked.current = false;
    }
  }
  return (
    <>
      <section className="membership-card">
        <h4>账号基本信息</h4>
        <dl className="account-facts">
          <div>
            <dt>用户 ID</dt>
            <dd>{u.id}</dd>
          </div>
          <div>
            <dt>注册时间</dt>
            <dd>{when(u.created_at)}</dd>
          </div>
          <div>
            <dt>最近成功登录</dt>
            <dd>{when(u.last_login_at)}</dd>
          </div>
          <div>
            <dt>绑定邮箱</dt>
            <dd>{u.email || "未绑定"}</dd>
          </div>
          <div>
            <dt>邮箱验证状态</dt>
            <dd>
              {u.email_verification_method === "admin"
                ? "管理员核验（未进行邮箱验证码验证）"
                : u.email_verified_at
                  ? "已通过邮箱验证码验证"
                  : "未验证"}
              {u.email_verified_at && (
                <small>{when(u.email_verified_at)}</small>
              )}
            </dd>
          </div>
        </dl>
      </section>
      {u.role === "admin" ? (
        <p className="notice">
          此处展示管理员账号资料，账号修改仅对普通用户开放。
        </p>
      ) : (
        <>
          <form
            className="membership-card membership-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                username !== u.username &&
                !window.confirm(
                  "修改登录用户名会退出该用户已有会话，确认保存？",
                )
              )
                return;
              if (
                await act({ action: "profile", username, name, note, reason })
              )
                setReason("");
            }}
          >
            <h4>编辑账号资料</h4>
            <label>
              登录用户名
              <input
                required
                minLength={2}
                maxLength={32}
                value={username}
                disabled={disabled}
                onChange={(e) => setUsername(e.target.value)}
              />
            </label>
            <label>
              显示名称
              <input
                required
                maxLength={50}
                value={name}
                disabled={disabled}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              管理员备注
              <textarea
                maxLength={1000}
                value={note}
                disabled={disabled}
                onChange={(e) => setNote(e.target.value)}
                placeholder="例如：客户联系情况、线下开通说明"
              />
            </label>
            <label>
              资料修改原因
              <input
                required
                minLength={3}
                maxLength={300}
                value={reason}
                disabled={disabled}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <button disabled={disabled} className="primary">
              保存账号资料
            </button>
          </form>
          <details className="membership-card">
            <summary>更换绑定邮箱</summary>
            <form
              className="membership-form"
              onSubmit={async (e) => {
                e.preventDefault();
                if (
                  !window.confirm(
                    "确认已核实客户身份并更换邮箱？旧会话和相关验证码会失效。",
                  )
                )
                  return;
                if (
                  await act({
                    action: "email",
                    email,
                    identityConfirmed: identity,
                    reason: emailReason,
                  })
                ) {
                  setEmail("");
                  setIdentity(false);
                  setEmailReason("");
                }
              }}
            >
              <p className="fine">
                此操作直接更换找回密码使用的邮箱，不发送邮件。系统将记录为“管理员核验”，用户以后通过邮箱找回密码验证后，会更新为“邮箱验证码验证”。
              </p>
              <label>
                新的绑定邮箱
                <input
                  type="email"
                  required
                  maxLength={254}
                  value={email}
                  disabled={disabled}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={identity}
                  required
                  disabled={disabled}
                  onChange={(e) => setIdentity(e.target.checked)}
                />
                我已核实客户身份和新邮箱归属
              </label>
              <label>
                邮箱变更原因
                <input
                  required
                  minLength={3}
                  maxLength={300}
                  value={emailReason}
                  disabled={disabled}
                  onChange={(e) => setEmailReason(e.target.value)}
                />
              </label>
              <button className="primary" disabled={disabled || !identity}>
                确认更换邮箱
              </button>
            </form>
          </details>
          <details className="membership-card">
            <summary>手动重置密码</summary>
            <form
              className="membership-form"
              onSubmit={async (e) => {
                e.preventDefault();
                setLocalError("");
                if (password !== confirm) {
                  setLocalError("两次输入的密码不一致。");
                  return;
                }
                if (
                  !window.confirm(
                    "确认重置密码？旧密码、旧登录会话和未使用的找回验证码将失效。",
                  )
                )
                  return;
                if (
                  await act({
                    action: "password",
                    password,
                    passwordConfirm: confirm,
                    reason: passwordReason,
                  })
                ) {
                  setPassword("");
                  setConfirm("");
                  setPasswordReason("");
                }
              }}
            >
              <p className="fine">
                至少8位，包含字母和数字。不能查看原密码。请通过你与客户约定的私密方式告知新密码；本操作不发送邮件，密码不会写入管理记录。
              </p>
              <label>
                重置为新密码
                <input
                  type="password"
                  required
                  minLength={8}
                  maxLength={128}
                  autoComplete="new-password"
                  value={password}
                  disabled={disabled}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              <label>
                再次确认新密码
                <input
                  type="password"
                  required
                  minLength={8}
                  maxLength={128}
                  autoComplete="new-password"
                  value={confirm}
                  disabled={disabled}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </label>
              <label>
                密码重置原因
                <input
                  required
                  minLength={3}
                  maxLength={300}
                  value={passwordReason}
                  disabled={disabled}
                  onChange={(e) => setPasswordReason(e.target.value)}
                />
              </label>
              {localError && (
                <p role="alert" className="error">
                  {localError}
                </p>
              )}
              <button className="primary" disabled={disabled}>
                确认重置密码
              </button>
            </form>
          </details>
          <section className="membership-card">
            <h4>账号状态与登录控制</h4>
            <div className="membership-form">
              <label>
                账号操作原因
                <input
                  ref={accountReasonInput}
                  aria-describedby="account-control-help"
                  aria-invalid={!!accountError}
                  minLength={3}
                  maxLength={300}
                  value={accountReason}
                  disabled={disabled}
                  onChange={(e) => {
                    setAccountReason(e.target.value);
                    setAccountError("");
                  }}
                  placeholder="必填，至少3个字，例如：客户申请停用"
                />
              </label>
            </div>
            <p id="account-control-help" className="fine">
              以下操作需先填写原因（3–300个字），用于管理员操作记录。每次操作成功后，原因会清空。
            </p>
            {accountError && (
              <p role="alert" className="error">
                {accountError}
              </p>
            )}
            <div className="membership-actions">
              <button
                disabled={disabled}
                onClick={async () => {
                  if (!validateAccountReason()) return;
                  if (
                    await save(
                      {
                        realGenerationEnabled: !u.real_generation_enabled,
                        reason: accountReason,
                      },
                      `/junbujian/users/${u.id}/generationAccess`,
                    )
                  )
                    setAccountReason("");
                }}
              >
                {u.real_generation_enabled ? "关闭生成权限" : "开启生成权限"}
              </button>
              <button
                disabled={disabled}
                onClick={async () => {
                  if (!validateAccountReason()) return;
                  if (
                    window.confirm(
                      u.status === "active"
                        ? "停用后用户不能登录或提交新任务。确认？"
                        : "确认恢复账号？",
                    ) &&
                    (await save(
                      {
                        status: u.status === "active" ? "suspended" : "active",
                        reason: accountReason,
                      },
                      `/junbujian/users/${u.id}/status`,
                    ))
                  )
                    setAccountReason("");
                }}
              >
                {u.status === "active" ? "停用账号" : "恢复账号"}
              </button>
              <button
                disabled={disabled}
                onClick={async () => {
                  if (!validateAccountReason()) return;
                  if (
                    window.confirm(
                      "确认强制退出该用户全部用户端登录？不会修改密码、套餐或作品。",
                    ) &&
                    (await act({ action: "logout", reason: accountReason }))
                  )
                    setAccountReason("");
                }}
              >
                强制退出登录
              </button>
            </div>
          </section>
        </>
      )}
    </>
  );
}
