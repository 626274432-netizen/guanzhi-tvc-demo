"use client";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  LockKeyhole,
  Clapperboard,
  ImageIcon,
  Sparkles,
} from "lucide-react";
import { BrandSignature, CreativeStage } from "./Brand";
import ServiceBrandLink from "./ServiceBrandLink";
import OffersDialog from "./OffersDialog";
export default function LoginForm({
  adminMode = false,
}: {
  adminMode?: boolean;
}) {
  const [mode, setMode] = useState<"login" | "register" | "reset">("register");
  const [username, setUsername] = useState(""),
    [password, setPassword] = useState(""),
    [confirm, setConfirm] = useState("");
  const [email, setEmail] = useState(""),
    [code, setCode] = useState(""),
    [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false),
    [sending, setSending] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [challenge, setChallenge] = useState("");
  const [retryAt, setRetryAt] = useState(0),
    [seconds, setSeconds] = useState(0),
    [status, setStatus] = useState<any>(null);
  const formVersion = useRef(0),
    sendLock = useRef(false),
    submitLock = useRef(false);
  const needsEmail = !adminMode && mode !== "login";
  useEffect(() => {
    if (!adminMode)
      fetch("/api/v1/auth/email/status")
        .then((r) => {
          if (!r.ok) throw Error();
          return r.json();
        })
        .then(setStatus)
        .catch(() => setError("暂时无法读取注册服务状态，请刷新。"));
  }, [adminMode]);
  useEffect(() => {
    const tick = () =>
      setSeconds(Math.max(0, Math.ceil((retryAt - Date.now()) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [retryAt]);
  function reset() {
    formVersion.current++;
    setCode("");
    setChallenge("");
    setNotice("");
    setError("");
  }
  function switchMode(v: typeof mode) {
    reset();
    setPassword("");
    setConfirm("");
    setMode(v);
  }
  async function post(path: string, body: any) {
    const r = await fetch("/api/v1/" + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const d = await r.json();
    if (!r.ok) throw Error(d.error?.message || "暂时无法操作，请稍后重试。");
    return d;
  }
  async function send() {
    if (sendLock.current || !needsEmail) return;
    sendLock.current = true;
    setSending(true);
    setError("");
    setNotice("");
    const version = formVersion.current;
    try {
      const d = await post("auth/email/send", {
        email,
        purpose: mode,
        emailPolicyVersion: "email-2026-10-01",
        consent,
        policyVersion: "2026-09-05.4",
      });
      if (version === formVersion.current) {
        setChallenge(d.challengeId);
        setRetryAt(Date.now() + d.retryAfter * 1000);
        setNotice("验证码已发送，10分钟内有效，请查看收件箱或垃圾邮件。");
      }
    } catch (e) {
      if (version === formVersion.current) setError((e as Error).message);
    } finally {
      setSending(false);
      sendLock.current = false;
    }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (submitLock.current) return;
    submitLock.current = true;
    setBusy(true);
    setError("");
    try {
      if (needsEmail && password !== confirm)
        throw Error("两次输入的密码不一致。");
      if (adminMode)
        await post("junbujian/auth/login", {
          username,
          password,
          consent,
          policyVersion: "2026-09-05.4",
        });
      else if (mode === "login")
        await post("auth/password/login", {
          username,
          password,
          consent,
          policyVersion: "2026-09-05.4",
        });
      else {
        const d = await post("auth/email/verify", {
          email,
          purpose: mode,
          emailPolicyVersion: "email-2026-10-01",
          challengeId: challenge,
          code,
          ...(mode === "register" ? { username } : {}),
          password,
          passwordConfirm: confirm,
          consent,
          policyVersion: "2026-09-05.4",
        });
        if (mode === "reset") {
          switchMode("login");
          setUsername(d.username);
          setNotice(
            `密码已重新设置。你的用户名是「${d.username}」，请使用新密码登录。`,
          );
          return;
        }
      }
      location.href = adminMode ? "/junbujian" : "/studio";
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      submitLock.current = false;
    }
  }
  return (
    <main className="login auth-entry">
      <div className="login-art">
        <a className="brand" href="/login">
          <BrandSignature />
        </a>
        <div className="login-story">
          <span className="eyebrow">GUANZHI · COMMERCIAL FILM STUDIO</span>
          <h1>
            好创意，
            <br />
            自有光芒。
          </h1>
          <p>
            从产品灵感，到品牌的高光时刻。
            <br />
            在这里，制作你的 TVC 广告视频与品牌海报。
          </p>
          <div className="auth-capabilities">
            <div>
              <Clapperboard size={20} />
              <div>
                <strong>TVC 广告视频</strong>
                <span>用文字与参考素材，呈现产品卖点和品牌故事。</span>
              </div>
            </div>
            <div>
              <ImageIcon size={20} />
              <div>
                <strong>海报制作</strong>
                <span>从产品宣传到活动推广，让创意变成视觉作品。</span>
              </div>
            </div>
            <div>
              <Sparkles size={20} />
              <div>
                <strong>提示词优化</strong>
                <span>帮助梳理画面描述，也可以直接开始创作。</span>
              </div>
            </div>
          </div>
          <CreativeStage />
        </div>
        <span className="login-foot">TVC 广告视频 / 品牌海报 / 创意表达</span>
      </div>
      <section className="login-panel">
        <div className="auth-toolbar">
          <span className="login-service-note">
            <ServiceBrandLink />
            支持
          </span>
          {!adminMode && (
            <OffersDialog
              autoOpen={mode !== "reset"}
              label="注册福利 · 查看套餐"
            />
          )}
        </div>
        <form onSubmit={submit}>
          <span className="login-form-kicker">WELCOME TO GUANZHI</span>
          {adminMode && (
            <span className="badge">
              <LockKeyhole size={14} /> 管理员入口
            </span>
          )}
          <h2>
            {adminMode
              ? "进入管理后台"
              : mode === "register"
                ? "创建你的创作账户"
                : mode === "reset"
                  ? "找回密码"
                  : "进入你的工作台"}
          </h2>
          {!adminMode && (
            <div className="email-tabs" role="group" aria-label="登录方式">
              {[
                ["login", "账号登录"],
                ["register", "注册账号"],
              ].map(([v, label]) => (
                <button
                  type="button"
                  key={v}
                  aria-pressed={mode === v}
                  disabled={busy || sending}
                  onClick={() => switchMode(v as typeof mode)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <p className="muted">
            {adminMode
              ? "使用超级管理员账号和密码登录，管理用户、套餐与运行记录。"
              : mode === "register"
                ? `注册时验证邮箱，赠送 ${status?.giftVideo ?? 3} 次视频、${status?.giftImage ?? 10} 次标准图片制作，赠送次数永久有效。`
                : mode === "reset"
                  ? "使用注册邮箱验证后设置新密码。此前仅用邮箱注册、尚未设置密码的账号，也可在这里设置。"
                  : "使用用户名和密码登录，继续你的视频与海报创作。"}
          </p>
          {(adminMode || mode !== "reset") && (
            <>
              <label htmlFor="username">
                {adminMode ? "管理员账号" : "用户名"}
              </label>
              <input
                id="username"
                autoComplete="username"
                required
                maxLength={adminMode ? 64 : mode === "register" ? 32 : 64}
                disabled={busy || sending}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={adminMode ? "输入管理员账号" : "输入用户名"}
              />
              {!adminMode && mode === "register" && (
                <p className="auth-field-hint">
                  2–32
                  位，可用中文、字母、数字、下划线或短横线；英文字母不区分大小写。
                </p>
              )}
            </>
          )}
          {needsEmail && (
            <>
              <label htmlFor="email">
                {mode === "reset" ? "注册邮箱" : "邮箱地址"}
              </label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                required
                maxLength={254}
                disabled={busy || sending}
                value={email}
                onChange={(e) => {
                  reset();
                  setEmail(e.target.value);
                }}
                placeholder="输入你常用的邮箱"
              />
            </>
          )}
          <div
            className={
              needsEmail
                ? "auth-passwords"
                : "auth-passwords auth-passwords-single"
            }
          >
            <div>
              <label htmlFor="password">
                {mode === "reset" && !adminMode ? "新密码" : "登录密码"}
              </label>
              <input
                id="password"
                type="password"
                autoComplete={needsEmail ? "new-password" : "current-password"}
                required
                minLength={needsEmail ? 8 : 1}
                maxLength={128}
                disabled={busy}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  needsEmail ? "至少8位，包含字母和数字" : "输入登录密码"
                }
              />
            </div>
            {needsEmail && (
              <div>
                <label htmlFor="password-confirm">确认密码</label>
                <input
                  id="password-confirm"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  maxLength={128}
                  disabled={busy}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="再次输入密码"
                />
              </div>
            )}
          </div>
          {needsEmail && (
            <>
              <label htmlFor="code">邮箱验证码</label>
              <div className="email-code-row">
                <input
                  id="code"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  value={code}
                  placeholder="6位验证码"
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                />
                <button
                  type="button"
                  onClick={send}
                  disabled={
                    sending ||
                    busy ||
                    seconds > 0 ||
                    !email ||
                    !consent ||
                    !status?.configured ||
                    (mode === "register" && !status?.registrationEnabled)
                  }
                >
                  {sending
                    ? "发送中…"
                    : seconds > 0
                      ? `${seconds}秒后重发`
                      : "获取验证码"}
                </button>
              </div>
              {status && !status.configured && (
                <p className="error">邮箱验证服务暂不可用，请联系管理员。</p>
              )}
              {mode === "register" && status && !status.registrationEnabled && (
                <p className="error">
                  当前暂未开放注册，已有账号仍可登录或找回密码。
                </p>
              )}
            </>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />
            <span>
              我已阅读并同意
              <a href="/legal" target="_blank" rel="noreferrer">
                使用约定
              </a>
              与
              <a href="/privacy" target="_blank" rel="noreferrer">
                隐私说明
              </a>
              {needsEmail && "，允许平台向填写的邮箱发送注册或找回密码验证码。"}
            </span>
          </label>
          {notice && (
            <p role="status" className="email-notice">
              {notice}
            </p>
          )}
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button
            className="primary"
            disabled={busy || sending || !consent || (needsEmail && !challenge)}
          >
            {busy
              ? "正在处理…"
              : adminMode
                ? "进入管理后台"
                : mode === "register"
                  ? "验证邮箱并注册"
                  : mode === "reset"
                    ? "验证邮箱并重设密码"
                    : "进入工作台"}
            <ArrowRight size={18} />
          </button>
          {!adminMode && (
            <p>
              <button
                className="login-text-action"
                type="button"
                disabled={busy || sending}
                onClick={() => switchMode(mode === "reset" ? "login" : "reset")}
              >
                {mode === "reset" ? "返回账号登录" : "忘记密码？通过邮箱找回"}
              </button>
            </p>
          )}
          {adminMode && (
            <p>
              <a href="/login">前往创作前台 →</a>
            </p>
          )}
          <p className="fine">
            {adminMode
              ? "管理员与普通用户会话相互独立。"
              : "套餐由管理员开通，本平台暂不提供在线支付。"}
          </p>
        </form>
      </section>
    </main>
  );
}
