"use client";
import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  UserRound,
  LogOut,
  CalendarDays,
  ShieldCheck,
} from "lucide-react";
import OffersDialog from "./OffersDialog";
export function AccountAvatar({ user }: { user: any }) {
  return (
    <span className="account-avatar">
      {user?.hasAvatar ? (
        <img src={`/api/v1/account/avatar?v=${user.revision}`} alt="个人头像" />
      ) : (
        user?.name?.slice(0, 1) || <UserRound size={20} />
      )}
    </span>
  );
}
export function packageSummary(data: any) {
  if (!data) return "正在读取权益";
  const packages = (data.grants || []).filter(
    (g: any) => g.kind === "package" && g.valid && g.video_total > g.video_used,
  );
  if (packages.length > 1) return `已开通 ${packages.length} 个套餐`;
  if (packages.length === 1) return packages[0].title;
  if (data.videoAvailable > 0 || data.imageAvailable > 0) return "赠送权益";
  return "暂无可用权益";
}
export default function AccountMenu({ user }: { user: any }) {
  const [open, setOpen] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const host = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!host.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  const ent = user?.entitlements;
  const expires = (ent?.grants || [])
    .filter(
      (g: any) =>
        g.kind === "package" &&
        g.valid &&
        g.video_total > g.video_used &&
        g.expires_at,
    )
    .map((g: any) => g.expires_at)
    .sort()[0];
  const email = user?.email
    ? user.email.replace(/^(.{1,2}).*(@.*)$/, "$1***$2")
    : "暂未绑定邮箱";
  return (
    <div className="account-menu" ref={host}>
      <button
        type="button"
        className="account-trigger"
        ref={trigger}
        aria-expanded={open}
        aria-controls="account-popover"
        onClick={() => setOpen(!open)}
      >
        <AccountAvatar user={user} />
        <span>
          <strong>{user?.name || "正在连接"}</strong>
          <small>
            {packageSummary(ent)} · 视频 {ent?.videoAvailable ?? "—"} 次
          </small>
        </span>
        <ChevronDown size={16} />
      </button>
      {open && (
        <section
          className="account-popover"
          id="account-popover"
          aria-label="我的账户"
        >
          <div className="account-menu-identity">
            <strong>{user?.name}</strong>
            <span>用户名：{user?.username || "—"}</span>
            <small>{email}</small>
          </div>
          <div className="account-mini-quota">
            <div>
              视频可用<strong>{ent?.videoAvailable ?? "—"} 次</strong>
              <small>进行中占用 {ent?.videoReserved ?? 0} 次</small>
            </div>
            <div>
              赠送图片<strong>{ent?.imageAvailable ?? "—"} 次</strong>
              <small>
                {ent?.imageUnlimited
                  ? "套餐图片权益可用"
                  : "无可用套餐图片权益"}
              </small>
            </div>
          </div>
          {expires && (
            <p className="account-expiry">
              最近到期：{new Date(expires).toLocaleDateString("zh-CN")}
            </p>
          )}
          <nav aria-label="账户操作">
            <a href="/account">
              <UserRound size={17} />
              个人中心
            </a>
            <a href="/billing">
              <CalendarDays size={17} />
              套餐与用量
            </a>
            <a href="/account#security">
              <ShieldCheck size={17} />
              账号安全
            </a>
          </nav>
          <OffersDialog label="查看套餐 / 联系开通" />
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button
            type="button"
            className="account-logout"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await fetch("/api/v1/auth/logout", {
                  method: "POST",
                });
                if (!r.ok) throw Error("退出失败，请重试");
                location.href = "/login";
              } catch (e) {
                setError((e as Error).message);
                setBusy(false);
              }
            }}
          >
            <LogOut size={16} />
            退出登录
          </button>
        </section>
      )}
    </div>
  );
}
