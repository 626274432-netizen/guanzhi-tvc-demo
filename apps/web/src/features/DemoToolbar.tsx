"use client";
import { useState } from "react";
export default function DemoToolbar() {
  const [open, setOpen] = useState(false);
  const [mail, setMail] = useState<
    { to: string; code: string; purpose: string; at: string }[]
  >([]);
  const [error, setError] = useState("");
  async function inbox() {
    setOpen(!open);
    if (!open) {
      try {
        const r = await fetch("/api/v1/demo/mail");
        const d = await r.json();
        setMail(d.messages || d.data?.messages || []);
      } catch {
        setError("读取失败，请重新打开演示收件箱。");
      }
    }
  }
  return (
    <aside
      aria-label="本机演示工具"
      style={{
        position: "fixed",
        bottom: 12,
        left: 16,
        right: 16,
        zIndex: 9999,
        background: "#08385b",
        color: "white",
        borderRadius: 14,
        padding: "10px 16px",
        boxShadow: "0 4px 24px #11365330",
        fontSize: 13,
      }}
    >
      {open && (
        <section
          style={{
            maxHeight: 240,
            overflowY: "auto",
            background: "white",
            color: "#173951",
            padding: 16,
            borderRadius: 8,
            marginBottom: 10,
          }}
        >
          <strong>演示收件箱 · 注册／找回密码验证码</strong>
          <p>仅展示本演示版的验证码，不发送真实邮件。重新打开可刷新。</p>
          {error && <p role="alert">{error}</p>}
          {mail.length ? (
            mail.map((m, i) => (
              <p key={i}>
                {m.to} · {m.purpose === "register" ? "注册" : "找回密码"} ·{" "}
                <b style={{ letterSpacing: 3 }}>{m.code}</b> ·{" "}
                {new Date(m.at).toLocaleTimeString("zh-CN")}
              </p>
            ))
          ) : (
            <p>还没有验证码，请先在注册或找回密码页面点击发送。</p>
          )}
        </section>
      )}
      <style>{`@media(max-width:600px){.demo-tool-row{gap:8px!important;font-size:11px}.demo-tool-note{display:none}}`}</style>
      <div
        className="demo-tool-row"
        style={{
          display: "flex",
          gap: 16,
          alignItems: "center",
          flexWrap: "wrap",
        }}
      >
        <strong>本机演示版</strong>
        <span className="demo-tool-note" style={{ flex: 1 }}>
          模拟模型 · 不发邮件 · 不实际收款 · 数据独立
        </span>
        <a href="/demo" style={{ color: "#bceaff" }}>
          演示说明与账号
        </a>
        <a href="/junbujian" style={{ color: "#bceaff" }}>
          后台管理
        </a>
        <button
          type="button"
          onClick={inbox}
          style={{
            border: "1px solid #78bbdf",
            borderRadius: 6,
            padding: "5px 10px",
            color: "white",
            background: "transparent",
          }}
        >
          {open ? "收起验证码" : "演示收件箱"}
        </button>
      </div>
    </aside>
  );
}
