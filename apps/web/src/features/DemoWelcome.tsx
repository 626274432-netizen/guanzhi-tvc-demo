"use client";
import { useState } from "react";
export default function DemoWelcome() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function enter(admin: boolean) {
    setBusy(true);
    setError("");
    try {
      const r = await fetch(
        "/api/v1/" + (admin ? "junbujian/auth/login" : "auth/password/login"),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            username: admin ? "demo_admin" : "demo_creator",
            password: "Demo12345",
            consent: true,
            policyVersion: "2026-09-05.4",
          }),
        },
      );
      const d = await r.json();
      if (!r.ok) throw Error(d.error?.message || "登录失败");
      window.location.href = admin ? "/junbujian" : "/studio";
    } catch (e) {
      setError(e instanceof Error ? e.message : "登录失败");
      setBusy(false);
    }
  }
  const button = {
    background: "#007ce8",
    border: 0,
    color: "white",
    padding: "15px 24px",
    borderRadius: 12,
    fontSize: 17,
    cursor: "pointer",
  };
  return (
    <main
      style={{
        maxWidth: 1000,
        margin: "0 auto",
        padding: "60px 24px 130px",
        color: "#123751",
      }}
    >
      <img
        src="/brand/guanzhi-logo-original.jpg"
        alt="观止云创"
        style={{ width: 100, borderRadius: 16 }}
      />
      <p style={{ color: "#368ac3", letterSpacing: 3 }}>
        GUANZHI · INTERACTIVE DEMO
      </p>
      <h1>观止云创创作工作台 · 演示版</h1>
      <p style={{ fontSize: 18, lineHeight: 1.9 }}>
        完整体验视频创作、海报制作与后台管理。操作和数据会保存在本机演示空间，模型输出采用示例视频、排版海报和固定提示词模板。
      </p>
      <div
        style={{ display: "flex", gap: 16, flexWrap: "wrap", margin: "28px 0" }}
      >
        <button style={button} disabled={busy} onClick={() => enter(false)}>
          进入创作工作台 →
        </button>
        <button
          style={{ ...button, background: "#154668" }}
          disabled={busy}
          onClick={() => enter(true)}
        >
          进入后台管理 →
        </button>
        <a href="/login" style={{ padding: 15 }}>
          体验注册／密码登录
        </a>
      </div>
      <p>点击进入即以演示身份同意站内使用说明。仅可在本机使用公开演示账号。</p>
      {error && <p role="alert">{error}</p>}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit,minmax(260px,1fr))",
          gap: 20,
        }}
      >
        {[
          [
            "01 · 视频创作",
            "文生视频、首尾帧、多参考素材、提示词优化、时长与比例、任务进度、播放下载、星标与回收站。视频按时长和比例输出演示动画，内容不由 AI 生成。",
          ],
          [
            "02 · 海报制作",
            "描述与参考图上传、尺寸画质选择、作品预览下载、再编辑、局部修改、扩图、变体。演示会输出带操作名称的排版示例，不代表模型画质或真实修图能力。",
          ],
          [
            "03 · 用户与套餐",
            "邮箱注册、验证码、找回密码、资料修改、次数用量、套餐展示。验证码在底部演示收件箱查看；后台开通套餐改变演示权益，不发生支付。",
          ],
          [
            "04 · 后台管理",
            "用户状态与授权、次数分配、套餐配置、作品和任务检查、水印设置、反馈与操作日志。使用现有管理流程，所有变更仅保存在演示库。",
          ],
        ].map(([title, body]) => (
          <section
            key={title}
            style={{
              background: "white",
              border: "1px solid #d7e6f2",
              borderRadius: 18,
              padding: 24,
            }}
          >
            <h2 style={{ fontSize: 20 }}>{title}</h2>
            <p style={{ lineHeight: 1.85 }}>{body}</p>
          </section>
        ))}
      </div>
      <section
        style={{
          background: "#e6f4ff",
          padding: 24,
          borderRadius: 18,
          marginTop: 24,
        }}
      >
        <h2>演示账号与素材</h2>
        <p>
          用户：<b>demo_creator</b>　后台：<b>demo_admin</b>　密码均为：
          <b>Demo12345</b>
        </p>
        <p>初始视频与图片各 100 次，后台可继续分配。重启保留演示记录。</p>
        <p>
          <a href="/demo-assets/reference.png" download>
            下载参考图片
          </a>
          　
          <a href="/demo-assets/reference.mp4" download>
            下载参考视频
          </a>
          　
          <a href="/demo-assets/reference.wav" download>
            下载参考音频
          </a>
        </p>
        <p>
          提示词示例：为一款蓝色旅行杯制作 8
          秒产品广告，晨光桌面，镜头缓慢推近，结尾突出产品轮廓。
        </p>
      </section>
      <p style={{ marginTop: 24 }}>
        Midjourney
        保留原有待接通状态。这里没有新增支付网关，也不会把模拟结果标为真实模型效果。
      </p>
    </main>
  );
}
