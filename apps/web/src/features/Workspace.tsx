"use client";
import { serviceMessage } from "./service-brand";
import ServiceBrandLink from "./ServiceBrandLink";
import PosterStudio from "./PosterStudio";
import WatermarkSettings from "./WatermarkSettings";
import { BrandSignature, ProductionHero } from "./Brand";
import PromptAssistant from "./PromptAssistant";
import MembershipPanel from "./MembershipPanel";
import AccountMenu from "./AccountMenu";
import AccountPanel from "./AccountPanel";
import { useEffect, useState, useRef } from "react";
import { registerWorkspaceTools } from "../lib/agent-tools";
import {
  Aperture,
  Sparkles,
  Clapperboard,
  FolderOpen,
  ArrowUpRight,
  ArrowRight,
  ImagePlus,
  Plus,
  Film,
  Download,
  RotateCcw,
  Trash2,
  ShieldCheck,
  Clock,
  Check,
  Loader2,
  Star,
  Play,
  Info,
  X,
} from "lucide-react";
type Asset = {
  assetId: string;
  name: string;
  url: string;
  role:
    | "first_frame"
    | "last_frame"
    | "reference_image"
    | "reference_video"
    | "reference_audio";
  durationMs?: number | null;
};
import type { GenerationView as Task } from "../../../../packages/contracts/src/video";
type User = {
  name: string;
  role: string;
  available: number;
  reserved: number;
  isOwner?: boolean;
  realGenerationEnabled?: boolean;
  entitlements?: {
    videoAvailable: number;
    videoReserved: number;
    imageAvailable: number;
    imageUnlimited: boolean;
  };
};
const states: Record<string, string> = {
  accepted: "已受理",
  queued: "排队中",
  running: "生成中",
  submitting: "正在提交创作任务",
  submission_unknown: "提交结果待核对",
  saving: "正在保存",
  succeeded: "已完成",
  failed: "未完成",
  save_failed: "保存待恢复",
  cancelled: "已取消",
};
async function api(path: string, options: RequestInit = {}) {
  const r = await fetch("/api/v1" + path, {
    ...options,
    headers: {
      ...(options.body instanceof FormData
        ? {}
        : { "Content-Type": "application/json" }),
      ...options.headers,
    },
  });
  const d = await r.json();
  if (r.status === 401) {
    location.href = location.pathname.startsWith("/junbujian")
      ? "/junbujian/login"
      : "/login";
    throw new Error("请先登录");
  }
  if (!r.ok)
    throw new Error(
      serviceMessage(d.error?.message || "") || "操作失败，请重试",
    );
  return d;
}
export default function Workspace({
  view,
}: {
  view: "studio" | "library" | "billing" | "settings" | "posters" | "account";
}) {
  const [me, setMe] = useState<User | null>(null),
    [tasks, setTasks] = useState<Task[]>([]),
    [mode, setMode] = useState<"text" | "frames" | "reference">("text"),
    [prompt, setPrompt] = useState(""),
    [resolution, setResolution] = useState("768P"),
    [duration, setDuration] = useState(4),
    [ratio, setRatio] = useState("16:9"),
    [assets, setAssets] = useState<Asset[]>([]),
    [consent, setConsent] = useState(false),
    [busy, setBusy] = useState(false),
    [uploading, setUploading] = useState(""),
    [notice, setNotice] = useState(""),
    [filter, setFilter] = useState("all"),
    [selected, setSelected] = useState<Task | null>(null),
    [pricing, setPricing] = useState<any>(null),
    [runtime, setRuntime] = useState<any>(null),
    [report, setReport] = useState(false),
    [reportText, setReportText] = useState("");
  const [estimate, setEstimate] = useState<any>(null),
    [estimateError, setEstimateError] = useState("");
  const selectedAssets =
    mode === "text"
      ? []
      : assets.filter((a) =>
          mode === "frames"
            ? !a.role.startsWith("reference_")
            : a.role.startsWith("reference_"),
        );
  const estimateBody = {
    mode,
    resolution,
    duration,
    ratio: mode === "frames" ? "adaptive" : ratio,
    count: 1,
    assets: selectedAssets.map(({ assetId, role }) => ({ assetId, role })),
  };
  const estimateKey = JSON.stringify(estimateBody);
  useEffect(() => {
    if (view !== "studio") return;
    let live = true;
    setEstimate(null);
    setEstimateError("");
    const timer = setTimeout(async () => {
      try {
        const result = await api("/estimates", {
          method: "POST",
          body: estimateKey,
        });
        if (live) setEstimate({ ...result, key: estimateKey });
      } catch (e) {
        if (live) setEstimateError((e as Error).message);
      }
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [estimateKey, view]);
  const key = useRef<string | null>(null),
    formFingerprint = useRef("");
  const activeFilter = useRef(filter);
  activeFilter.current = filter;
  const refreshSequence = useRef(0);
  async function refresh() {
    const requestFilter = filter;
    const sequence = ++refreshSequence.current;
    const [u, t] = await Promise.all([
      api("/me"),
      view === "posters"
        ? Promise.resolve({ tasks: [] })
        : api(
            "/generations?scope=" + (filter === "trash" ? "trash" : "active"),
          ),
    ]);
    if (view !== "posters" && !pricing)
      setPricing({ unit: "counts", version: "counts-v1" });
    const capabilities = await api("/capabilities");
    if (
      requestFilter !== activeFilter.current ||
      sequence !== refreshSequence.current
    )
      return;
    setRuntime(capabilities);
    setMe(u);
    setTasks(t.tasks);
  }
  useEffect(() => {
    refresh().catch((e) => setNotice(e.message));
    const id = setInterval(() => refresh().catch(() => {}), 3000);
    return () => clearInterval(id);
  }, [filter]);
  useEffect(() => {
    if (selected) {
      const current = tasks.find((t) => t.id === selected.id);
      if (current) setSelected(current);
    }
  }, [tasks]);
  useEffect(() => {
    if (!me || view !== "studio") return;
    return registerWorkspaceTools((value) => {
      setMode("text");
      setPrompt(value);
      setConsent(false);
      setNotice("草稿已填写，请确认后提交。");
    });
  }, [!!me, view]);
  useEffect(() => {
    if (!selected && !report) return;
    const previous = document.activeElement as HTMLElement | null;
    const modal = document.querySelector(".modal");
    const elements = () =>
      Array.from(
        modal?.querySelectorAll<HTMLElement>(
          "button:not([disabled]),a[href],textarea,input,select",
        ) || [],
      );
    elements()[0]?.focus();
    function keyboard(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setSelected(null);
        setReport(false);
      }
      if (e.key === "Tab") {
        const els = elements(),
          first = els[0],
          last = els.at(-1);
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    }
    document.addEventListener("keydown", keyboard);
    return () => {
      document.removeEventListener("keydown", keyboard);
      previous?.focus();
    };
  }, [!!selected, report]);
  const visible = tasks.filter((t) =>
    filter === "trash"
      ? !!t.deletedAt
      : !t.deletedAt && (filter !== "starred" || t.starred),
  );
  const pending = tasks.filter((t) =>
    ["accepted", "queued", "running", "saving"].includes(t.state),
  ).length;
  async function upload(file: File | undefined, role: Asset["role"]) {
    if (!file) return;
    setUploading(role);
    setNotice("");
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("rightsConfirmed", String(consent));
      const a = await api("/assets", { method: "POST", body: form });
      setAssets((old) => [
        ...old.filter((x) => role.startsWith("reference_") || x.role !== role),
        {
          assetId: a.id,
          name: a.name,
          url: "/api/v1/assets/" + a.id,
          role,
          durationMs: a.durationMs,
        },
      ]);
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setUploading("");
    }
  }
  const referenceUploadBusy = useRef(false);
  const [referenceDragOver, setReferenceDragOver] = useState(false);
  async function uploadReferences(files: File[]) {
    if (!files.length || uploading || referenceUploadBusy.current) return;
    if (!consent) {
      setNotice("请先确认素材权属，再添加参考素材。");
      return;
    }
    const counts: Record<string, number> = { image: 0, video: 0, audio: 0 };
    for (const a of assets) {
      if (a.role.startsWith("reference_")) counts[a.role.slice(10)]++;
    }
    for (const file of files) {
      const kind = file.type.split("/")[0];
      if (!(kind in counts)) {
        setNotice(`无法识别 ${file.name}，请选择支持的图片、视频或音频文件。`);
        return;
      }
      counts[kind]++;
    }
    if (counts.image > 9 || counts.video > 3 || counts.audio > 3) {
      setNotice("参考素材最多 9 张图片、3 个视频、3 个音频，请减少本次选择。");
      return;
    }
    referenceUploadBusy.current = true;
    setNotice("");
    const errors: string[] = [];
    let completed = 0;
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setUploading(`参考素材 ${i + 1}/${files.length}`);
        try {
          const form = new FormData();
          form.set("file", file);
          form.set("rightsConfirmed", "true");
          const a = await api("/assets", { method: "POST", body: form });
          const role: Asset["role"] =
            a.mediaKind === "video"
              ? "reference_video"
              : a.mediaKind === "audio"
                ? "reference_audio"
                : "reference_image";
          setAssets((old) => [
            ...old,
            {
              assetId: a.id,
              name: a.name,
              url: "/api/v1/assets/" + a.id,
              role,
              durationMs: a.durationMs,
            },
          ]);
          completed++;
        } catch (e) {
          errors.push(`${file.name}：${(e as Error).message}`);
        }
      }
      setNotice(
        errors.length
          ? `已添加 ${completed} 个素材。${errors.join("；")}`
          : `已添加 ${completed} 个参考素材，参数已自动更新。`,
      );
    } finally {
      referenceUploadBusy.current = false;
      setUploading("");
    }
  }
  async function submit() {
    setBusy(true);
    setNotice("");
    try {
      const body = {
        mode,
        prompt,
        resolution,
        duration,
        ratio: mode === "frames" ? "adaptive" : ratio,
        count: 1,
        assets: selectedAssets.map(({ assetId, role }) => ({ assetId, role })),
        rightsConfirmed: consent,
        policyVersion: "2026-09-05.4",
      };
      const fingerprint = JSON.stringify(body);
      if (fingerprint !== formFingerprint.current) {
        key.current = null;
        formFingerprint.current = fingerprint;
      }
      key.current ??= crypto.randomUUID();
      const q = await api("/quotes", {
        method: "POST",
        body: JSON.stringify(body),
      });
      if (
        !estimate ||
        estimate.key !== estimateKey ||
        q.isMock !== runtime?.isMock ||
        q.units !== estimate.points ||
        q.pricingVersion !== estimate.snapshot.version ||
        q.watermarkRemoved !== estimate.watermarkRemoved
      ) {
        setPricing({ unit: "counts", version: "counts-v1" });
        setEstimate({
          points: q.units,
          watermarkRemoved: q.watermarkRemoved,
          snapshot: q.snapshot,
          key: estimateKey,
        });
        setNotice("参数或水印设置已更新，请确认后再次提交。");
        return;
      }
      await api("/generations", {
        method: "POST",
        headers: { "Idempotency-Key": key.current },
        body: JSON.stringify({ ...body, quoteId: q.id }),
      });
      key.current = null;
      setNotice("任务已受理。你可以离开页面，稍后在作品库查看。");
      await refresh();
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function action(t: Task, verb: string) {
    try {
      await api(
        "/generations/" +
          t.id +
          (verb === "restore"
            ? "/restore"
            : verb === "cancel"
              ? "/cancel"
              : verb === "retry-save"
                ? "/retry-save"
                : ""),
        {
          method:
            verb === "trash" ? "DELETE" : verb === "star" ? "PATCH" : "POST",
          ...(verb === "star"
            ? { body: JSON.stringify({ starred: !t.starred }) }
            : {}),
        },
      );
      if (verb === "trash") setSelected(null);
      await refresh();
    } catch (e) {
      setNotice((e as Error).message);
    }
  }
  function reuse(t: Task) {
    setMode(t.mode);
    setPrompt(t.prompt);
    setResolution(t.resolution);
    setDuration(t.duration);
    setRatio(t.ratio === "adaptive" ? "16:9" : t.ratio);
    setAssets(
      (t.assets || []).map((a) => ({
        ...a,
        url: "/api/v1/assets/" + a.assetId,
      })),
    );
    setConsent(false);
    setSelected(null);
    setNotice("参数已填入，请确认素材权属后再提交。");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  return (
    <div className="shell">
      <aside className="sidebar">
        <a className="brand" href="/studio">
          <BrandSignature />
        </a>
        <details className="mobile-account">
          <summary>更多</summary>
          <div>
            <a href="/account">个人中心</a>
            <a href="/settings/watermark">AI 水印设置</a>
            <button onClick={() => setReport(true)}>问题反馈</button>
            <button
              onClick={async () => {
                await api("/auth/logout", { method: "POST" });
                location.href = "/login";
              }}
            >
              退出登录
            </button>
          </div>
        </details>
        <div className="workspace-label">
          创作空间 <span>PRODUCTION</span>
        </div>
        <nav>
          <a className={view === "studio" ? "active" : ""} href="/studio">
            <Clapperboard size={19} />
            视频创作
            <ArrowUpRight size={15} />
          </a>
          <a className={view === "posters" ? "active" : ""} href="/posters">
            <ImagePlus size={19} />
            海报制作
          </a>
          <a className={view === "library" ? "active" : ""} href="/library">
            <FolderOpen size={19} />
            我的作品
          </a>
          <a className={view === "billing" ? "active" : ""} href="/billing">
            <Clock size={19} />
            套餐与用量
          </a>
          <a
            className={view === "settings" ? "active" : ""}
            href="/settings/watermark"
          >
            <ShieldCheck size={19} />
            AI 水印设置
          </a>
        </nav>
        <div className="sidebar-bottom">
          <button onClick={() => setReport(true)}>问题反馈</button>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="breadcrumb">
            <span className="topbar-brand-name">观止云创TVC制作中心</span>{" "}
            <span>/</span>{" "}
            {view === "posters"
              ? "海报制作"
              : view === "studio"
                ? "视频创作"
                : view === "library"
                  ? "我的作品"
                  : view === "settings"
                    ? "AI 水印设置"
                    : view === "billing"
                      ? "套餐与用量"
                      : view === "account"
                        ? "个人中心"
                        : "创作工作台"}
          </div>
          <AccountMenu user={me} />
        </header>
        <div className={`content view-${view}`}>
          <div className="page-heading">
            <div>
              <div className="eyebrow">
                {view === "posters"
                  ? "CREATE YOUR VISUAL"
                  : view === "studio"
                    ? "CREATE & DIRECT"
                    : view === "library"
                      ? "YOUR COLLECTION"
                      : view === "settings"
                        ? "WATERMARK & RESPONSIBILITY"
                        : view === "billing"
                          ? "YOUR USAGE"
                          : view === "account"
                            ? "YOUR ACCOUNT"
                            : "WORKSPACE CONTROL"}
              </div>
              <div className="page-heading-title">
                <h1>
                  {view === "posters"
                    ? "海报制作"
                    : view === "studio"
                      ? "视频创作"
                      : view === "library"
                        ? "我的作品"
                        : view === "settings"
                          ? "AI 水印设置"
                          : view === "billing"
                            ? "套餐与用量"
                            : view === "account"
                              ? "个人中心"
                              : "创作工作台"}
                </h1>
              </div>
              <p>
                {view === "posters"
                  ? "把想法，变成画面。你的品牌海报与产品主视觉工作台。"
                  : view === "studio"
                    ? "你的专属 TVC 广告制作工作台。"
                    : view === "library"
                      ? "每一次尝试，都为下一次创作留下线索。"
                      : view === "settings"
                        ? "管理新视频的画面水印，了解发布与标识义务。"
                        : view === "billing"
                          ? "每一笔额度，都有记录可查。"
                          : view === "account"
                            ? "管理个人资料、账号安全与创作权益。"
                            : "让每个创意成为作品。"}
              </p>
            </div>
            <span className="model-tag">
              <Aperture size={19} />
              <ServiceBrandLink />
              <span>{runtime?.isMock ? "体验模式" : "创作服务"}</span>
            </span>
          </div>
          {view === "account" && <AccountPanel onSaved={refresh} />}
          {view === "posters" && <PosterStudio />}
          {view === "studio" && <ProductionHero />}
          {notice && (
            <div className="notice" role="status">
              {notice}
              <button aria-label="关闭提示" onClick={() => setNotice("")}>
                <X size={16} />
              </button>
            </div>
          )}
          {view === "settings" ? (
            <WatermarkSettings />
          ) : view === "account" ? null : view === "billing" ? (
            <>
              <MembershipPanel />
            </>
          ) : view === "posters" ? null : (
            <div
              className={view === "studio" ? "workspace-grid" : "library-grid"}
            >
              {view === "studio" && (
                <section className="composer panel compact-composer">
                  <div className="panel-title">
                    <h2>创作设置</h2>
                    <span>01 / INPUT</span>
                  </div>
                  <div
                    className="mode-tabs"
                    role="tablist"
                    aria-label="生成模式"
                  >
                    <button
                      role="tab"
                      aria-selected={mode === "text"}
                      className={mode === "text" ? "selected" : ""}
                      onClick={() => setMode("text")}
                    >
                      文生视频
                    </button>
                    <button
                      role="tab"
                      aria-selected={mode === "frames"}
                      className={mode === "frames" ? "selected" : ""}
                      onClick={() => setMode("frames")}
                    >
                      图生视频
                    </button>
                    <button
                      role="tab"
                      aria-selected={mode === "reference"}
                      className={mode === "reference" ? "selected" : ""}
                      onClick={() => setMode("reference")}
                    >
                      多参考
                    </button>
                  </div>
                  <PromptAssistant
                    prompt={prompt}
                    context={{
                      ...estimateBody,
                      rightsConfirmed: consent,
                      policyVersion: runtime?.policyVersion,
                    }}
                    disabled={!!uploading || busy || !runtime}
                    onApply={setPrompt}
                  />
                  <label className="check rights">
                    <input
                      type="checkbox"
                      checked={consent}
                      onChange={(e) => setConsent(e.target.checked)}
                    />
                    <span>
                      我有权使用提示词和素材，涉及他人肖像或声音时已取得必要授权，并同意
                      <a href="/legal" target="_blank">
                        内容规范
                      </a>
                      。
                    </span>
                  </label>
                  {mode === "frames" && (
                    <div className="upload-grid">
                      {(["first_frame", "last_frame"] as const).map(
                        (role, i) => {
                          const a = assets.find((x) => x.role === role);
                          return (
                            <div className="upload" key={role}>
                              {a ? (
                                <>
                                  <img
                                    src={a.url}
                                    alt={i ? "尾帧预览" : "首帧预览"}
                                  />
                                  <button
                                    className="remove"
                                    aria-label="移除此帧"
                                    onClick={() =>
                                      setAssets((old) =>
                                        old.filter((x) => x.role !== role),
                                      )
                                    }
                                  >
                                    <X size={15} />
                                  </button>
                                  <span>{i ? "尾帧" : "首帧"}</span>
                                </>
                              ) : (
                                <label>
                                  <ImagePlus size={18} />
                                  <strong>
                                    {uploading === role
                                      ? "上传中…"
                                      : i
                                        ? "添加尾帧"
                                        : "添加首帧"}
                                  </strong>
                                  <input
                                    aria-label={i ? "上传尾帧" : "上传首帧"}
                                    type="file"
                                    accept="image/jpeg,image/png,image/webp"
                                    disabled={!consent || !!uploading}
                                    onChange={(e) => {
                                      upload(e.target.files?.[0], role);
                                      e.target.value = "";
                                    }}
                                  />
                                </label>
                              )}
                            </div>
                          );
                        },
                      )}
                    </div>
                  )}
                  {mode === "frames" && (
                    <p className="compact-frame-help">
                      JPG / PNG / WebP · 每张 ≤10MB
                    </p>
                  )}
                  {mode === "reference" && (
                    <div className="reference-assets">
                      <label
                        className={`reference-upload ${referenceDragOver ? "drag-over" : ""}`}
                        aria-disabled={!consent || !!uploading}
                        onDragOver={(e) => {
                          e.preventDefault();
                          if (consent && !uploading) setReferenceDragOver(true);
                        }}
                        onDragLeave={() => setReferenceDragOver(false)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setReferenceDragOver(false);
                          uploadReferences(Array.from(e.dataTransfer.files));
                        }}
                      >
                        <input
                          className="reference-file-input"
                          type="file"
                          multiple
                          accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,audio/mpeg,audio/mp3,audio/wav,audio/x-wav"
                          aria-label="添加参考素材：图片、视频或音频，可多选"
                          disabled={!consent || !!uploading}
                          onChange={(e) => {
                            const files = Array.from(e.target.files || []);
                            e.target.value = "";
                            uploadReferences(files);
                          }}
                        />
                        <span className="reference-upload-icon">
                          {uploading ? (
                            <Loader2 className="spin" size={18} />
                          ) : (
                            <Plus size={18} />
                          )}
                        </span>
                        <span>
                          <strong>
                            {uploading
                              ? `正在上传 ${uploading}`
                              : "添加参考素材"}
                          </strong>
                          <small>
                            {!consent
                              ? "先勾选上方素材权属确认"
                              : "图片、视频、音频 · 可多选或拖入"}
                          </small>
                        </span>
                      </label>
                      {selectedAssets.map((a, i) => (
                        <div className="reference-item" key={a.assetId}>
                          <span>
                            <b className="reference-kind">
                              {a.role === "reference_image"
                                ? "图片"
                                : a.role === "reference_video"
                                  ? "视频"
                                  : "音频"}{" "}
                              {
                                selectedAssets
                                  .slice(0, i + 1)
                                  .filter((x) => x.role === a.role).length
                              }
                            </b>{" "}
                            {a.name}
                            {a.durationMs
                              ? ` · ${(a.durationMs / 1000).toFixed(3)} 秒`
                              : ""}
                          </span>
                          <button
                            onClick={() =>
                              setAssets((old) =>
                                old.filter((x) => x.assetId !== a.assetId),
                              )
                            }
                          >
                            移除
                          </button>
                        </div>
                      ))}
                      <details className="compact-upload-help">
                        <summary>素材要求 · 图片 / 视频 / 音频</summary>
                        <p>
                          最多 9 张图片、3 个视频、3
                          个音频；视频、音频各自总时长不超过 15
                          秒。音频需搭配图片或视频。按列表顺序引用图片 1、视频
                          1、音频 1。
                        </p>
                        <p>
                          图片 ≤10MB，视频 ≤50MB，音频
                          ≤15MB；素材上传还受合计大小限制。
                        </p>
                      </details>
                    </div>
                  )}
                  <div className="compact-settings">
                    <div
                      className="compact-resolution"
                      role="group"
                      aria-label="清晰度"
                    >
                      <span>清晰度</span>
                      <div className="compact-segments">
                        {["768P", "2K"].map((value) => (
                          <button
                            type="button"
                            key={value}
                            aria-pressed={resolution === value}
                            className={resolution === value ? "selected" : ""}
                            onClick={() => setResolution(value)}
                          >
                            {value}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="compact-duration">
                      <label htmlFor="duration">时长</label>
                      <div className="duration-control">
                        <input
                          id="duration"
                          type="range"
                          min={4}
                          max={15}
                          step={1}
                          value={duration}
                          aria-label="视频时长"
                          aria-valuetext={`${duration} 秒`}
                          onChange={(e) => setDuration(Number(e.target.value))}
                        />
                        <div className="duration-scale">
                          <span>4 秒</span>
                          <output htmlFor="duration">{duration} 秒</output>
                          <span>15 秒</span>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div
                    className="compact-ratio"
                    role="group"
                    aria-label="画面比例"
                  >
                    <span>比例</span>
                    {mode === "frames" ? (
                      <div className="compact-adaptive">
                        自动 · 跟随首帧或尾帧图片
                      </div>
                    ) : (
                      <div className="compact-segments">
                        {["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"].map(
                          (r) => (
                            <button
                              type="button"
                              key={r}
                              aria-pressed={ratio === r}
                              className={ratio === r ? "selected" : ""}
                              onClick={() => setRatio(r)}
                            >
                              {r}
                            </button>
                          ),
                        )}
                      </div>
                    )}
                  </div>
                  <div className="generate-footer">
                    <div className="estimate">
                      <span>本次消耗</span>
                      <strong>
                        {estimate?.key === estimateKey ? estimate.points : "—"}{" "}
                        次视频
                      </strong>
                    </div>
                    {estimateError && <p className="error">{estimateError}</p>}
                    {!estimateError && !estimate && (
                      <p className="fine">正在检查参数…</p>
                    )}
                    {estimate &&
                      me &&
                      (me.entitlements?.videoAvailable ?? 0) < 1 && (
                        <p className="error">
                          视频次数不足，请联系管理员开通套餐。
                        </p>
                      )}
                    <button
                      className="primary"
                      onClick={submit}
                      disabled={
                        busy ||
                        !me ||
                        !pricing ||
                        !runtime ||
                        (runtime.isMock === false &&
                          !me?.isOwner &&
                          !me?.realGenerationEnabled) ||
                        !estimate ||
                        estimate.key !== estimateKey ||
                        (me && (me.entitlements?.videoAvailable ?? 0) < 1) ||
                        !consent ||
                        !prompt.trim() ||
                        !!uploading ||
                        (mode === "frames" && !assets.length)
                      }
                    >
                      {busy ? (
                        <Loader2 className="spin" size={19} />
                      ) : (
                        <Plus size={19} />
                      )}{" "}
                      {busy
                        ? "提交中…"
                        : runtime?.isMock === false
                          ? "消耗 1 次并生成视频"
                          : "创建测试任务"}
                      <ArrowRight size={18} />
                    </button>
                    {runtime?.isMock === false &&
                      me &&
                      !me.isOwner &&
                      !me.realGenerationEnabled && (
                        <p className="error">
                          管理员尚未为此账号开启真实生成权限，请联系管理员。
                        </p>
                      )}
                    <p className="fine">
                      {runtime?.isMock === false
                        ? "提交后不可取消，关闭网页后仍会继续处理。"
                        : runtime?.isDemo
                          ? "本机演示：按所选时长和比例输出排版示例短片。不会调用模型，不产生费用。"
                          : "当前模拟测试按同一次数规则演练，不消耗真实生成资源。测试片固定 4 秒、768P。"}
                    </p>
                  </div>
                </section>
              )}
              <section className="results">
                <div className="results-heading">
                  <h2>
                    {view === "studio" ? "创作记录" : "作品库"}
                    <span>{visible.length}</span>
                  </h2>
                  {pending > 0 && (
                    <span className="pending">
                      <span className="dot" />
                      {pending} 个任务进行中
                    </span>
                  )}
                </div>
                <div className="filters">
                  {[
                    ["all", "全部"],
                    ["starred", "星标"],
                    ["trash", "回收站"],
                  ].map(([v, l]) => (
                    <button
                      className={filter === v ? "selected" : ""}
                      key={v}
                      onClick={() => setFilter(v)}
                    >
                      {l}
                    </button>
                  ))}
                  <span className="fine">自动保存 · 私有可见</span>
                </div>
                {!visible.length ? (
                  <div className="empty">
                    <div className="empty-frame">
                      <Film size={34} />
                      <span>YOUR NEXT FRAME</span>
                    </div>
                    <h3>
                      {filter === "trash"
                        ? "回收站是空的"
                        : filter === "starred"
                          ? "还没有星标作品"
                          : "第一条作品，从一个想法开始"}
                    </h3>
                    <p>
                      {filter === "all"
                        ? "完成左侧设置，创建你的第一个测试任务。"
                        : "你的作品始终由你整理。"}
                      <br />
                      {filter === "all"
                        ? "记录会保存在服务端，刷新页面也不会丢失。"
                        : ""}
                    </p>
                    <div className="steps">
                      <span>01 描述画面</span>
                      <ArrowRight size={14} />
                      <span>02 提交任务</span>
                      <ArrowRight size={14} />
                      <span>03 预览下载</span>
                    </div>
                  </div>
                ) : (
                  <div className="task-grid">
                    {visible.map((t) => (
                      <article className="task-card" key={t.id}>
                        <button
                          className={
                            "task-preview " +
                            (t.state === "succeeded" ? "done" : "")
                          }
                          onClick={() => setSelected(t)}
                          aria-label="打开作品详情"
                        >
                          {t.state === "succeeded" && t.output?.playbackUrl && (
                            <video
                              className="task-cover"
                              src={t.output.playbackUrl + "#t=0.1"}
                              preload="metadata"
                              muted
                              playsInline
                              aria-hidden="true"
                              tabIndex={-1}
                            />
                          )}
                          <div className="task-watermark">
                            {t.isMock ? "MOCK / 测试片" : "AI 生成"}
                          </div>
                          {t.state === "succeeded" ? (
                            <Play size={32} />
                          ) : [
                              "failed",
                              "save_failed",
                              "cancelled",
                              "submission_unknown",
                            ].includes(t.state) ? (
                            <Info size={30} />
                          ) : (
                            <Loader2 className="spin" size={30} />
                          )}
                          <span className="task-state">
                            {states[t.state] || t.state}
                          </span>
                        </button>
                        <div className="task-info">
                          <p>{t.prompt}</p>
                          <div className="task-meta">
                            <span>
                              {t.mode === "text"
                                ? "文生视频"
                                : t.mode === "frames"
                                  ? "图生视频"
                                  : "多参考"}{" "}
                              · {t.duration}s · {t.resolution}
                            </span>
                            <span>
                              {new Date(t.createdAt).toLocaleTimeString(
                                "zh-CN",
                                { hour: "2-digit", minute: "2-digit" },
                              )}
                            </span>
                          </div>
                          <div className="task-actions">
                            {filter === "trash" ? (
                              <button onClick={() => action(t, "restore")}>
                                <RotateCcw size={15} />
                                恢复
                              </button>
                            ) : (
                              <>
                                <button
                                  className={t.starred ? "starred" : ""}
                                  aria-label="切换星标"
                                  onClick={() => action(t, "star")}
                                >
                                  <Star
                                    size={16}
                                    fill={t.starred ? "currentColor" : "none"}
                                  />
                                </button>
                                <button onClick={() => setSelected(t)}>
                                  查看详情
                                  <ArrowUpRight size={14} />
                                </button>
                                {t.state === "succeeded" && (
                                  <a
                                    aria-label="下载视频"
                                    href={
                                      "/api/v1/generations/" +
                                      t.id +
                                      "/download?attachment=1"
                                    }
                                  >
                                    <Download size={16} />
                                  </a>
                                )}
                                <button
                                  aria-label="移入回收站"
                                  onClick={() => action(t, "trash")}
                                >
                                  <Trash2 size={16} />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
                <div className="result-footer">
                  <ShieldCheck size={14} />
                  素材和作品仅对你与授权管理员可见
                </div>
              </section>
            </div>
          )}
        </div>
      </main>
      {selected && (
        <div className="modal-backdrop" onClick={() => setSelected(null)}>
          <section
            role="dialog"
            aria-modal="true"
            aria-label="作品详情"
            className="modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="panel-title">
              <h2>作品详情</h2>
              <button aria-label="关闭详情" onClick={() => setSelected(null)}>
                <X />
              </button>
            </div>
            <span className="badge">
              {selected.isMock ? "模拟测试" : "AI 生成"} ·{" "}
              {states[selected.state]}
            </span>
            {selected.output ? (
              <video
                controls
                autoPlay={false}
                src={selected.output.playbackUrl}
              />
            ) : (
              <div className="video-wait">
                <Clock size={32} />
                <p>
                  {serviceMessage(selected.message || "") ||
                    "后台正在处理，你可以稍后返回。"}
                </p>
              </div>
            )}
            <p className="fine">
              {selected.isMock
                ? runtime?.isDemo
                  ? "这是本机排版示例短片，时长与比例跟随设置。它用于演示工作流程，不代表 AI 生成效果。"
                  : "文件为固定 4 秒测试片，不反映本次提示词或参考图。"
                : selected.watermarkRemoved
                  ? "本视频由 AI 生成，按提交时的申请不添加画面水印，隐式标识保留。公开发布时请主动声明并添加平台 AI 标识。"
                  : "本视频由云创算力提供生成服务，保留 AI 标识。"}
            </p>
            {selected.billingUnit === "counts" ? (
              <div>
                <h3>次数记录</h3>
                <p>成功生成一条扣一次。失败退回占用，下载不重复扣次。</p>
                <p>
                  {selected.state === "succeeded"
                    ? "已消耗 1 次视频"
                    : ["failed", "cancelled"].includes(selected.state)
                      ? "占用次数已退回"
                      : "占用 1 次视频"}
                </p>
              </div>
            ) : (
              <p className="fine">
                旧版任务，保留原作品与记录，不占用当前套餐次数。
              </p>
            )}
            <h3>画面描述</h3>
            <p className="full-prompt">{selected.prompt}</p>
            <div className="task-meta">
              请求参数：{selected.resolution} · {selected.duration} 秒 ·{" "}
              {selected.ratio}
            </div>
            {selected.message && <p>{serviceMessage(selected.message)}</p>}
            <div className="modal-actions">
              {view === "studio" && (
                <button onClick={() => reuse(selected)}>
                  <RotateCcw size={16} />
                  复用参数
                </button>
              )}
              {selected.output && (
                <a
                  className="primary"
                  href={
                    "/api/v1/generations/" +
                    selected.id +
                    "/download?attachment=1"
                  }
                >
                  <Download size={16} />
                  下载视频
                </a>
              )}
              {(selected.isMock
                ? ["accepted", "queued", "running"].includes(selected.state)
                : selected.state === "accepted") && (
                <button onClick={() => action(selected, "cancel")}>
                  取消任务
                </button>
              )}
              {!selected.isMock && selected.state === "save_failed" && (
                <button onClick={() => action(selected, "retry-save")}>
                  重试保存（不重新生成）
                </button>
              )}
            </div>
          </section>
        </div>
      )}
      {report && (
        <div className="modal-backdrop">
          <form
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-label="问题反馈"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api("/reports", {
                  method: "POST",
                  body: JSON.stringify({
                    kind: "feedback",
                    message: reportText,
                  }),
                });
                setReport(false);
                setReportText("");
                setNotice("反馈已保存，管理员可在管理后台查看。");
              } catch (e) {
                setNotice((e as Error).message);
              }
            }}
          >
            <div className="panel-title">
              <h2>问题反馈</h2>
              <button
                type="button"
                aria-label="关闭反馈"
                onClick={() => setReport(false)}
              >
                <X />
              </button>
            </div>
            <p className="muted">
              请描述遇到的问题。不要填写 API Key、身份证号等敏感信息。
            </p>
            <textarea
              aria-label="反馈内容"
              value={reportText}
              onChange={(e) => setReportText(e.target.value)}
              minLength={5}
              maxLength={2000}
              required
              placeholder="在哪个页面，做了什么，遇到了什么问题…"
            />
            <button className="primary" type="submit">
              提交反馈
              <ArrowRight size={16} />
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
