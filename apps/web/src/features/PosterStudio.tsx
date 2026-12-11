"use client";
import { serviceMessage } from "./service-brand";
import { useEffect, useRef, useState } from "react";
import {
  ImagePlus,
  Sparkles,
  ArrowUpRight,
  ArrowLeft,
  Download,
  RotateCcw,
  Trash2,
  Star,
  X,
  Loader2,
  SlidersHorizontal,
  Paintbrush,
  Maximize,
  Images,
  LockKeyhole,
} from "lucide-react";
import "./poster.css";
const states: Record<string, string> = {
  accepted: "等待生成",
  generating: "正在绘制",
  saving: "保存作品",
  succeeded: "已完成",
  failed: "未完成",
  submission_unknown: "待核对",
  save_failed: "保存待恢复",
  billing_pending: "账单核对中",
};
const format = (n: number) => Number(n.toFixed(4)).toString();
async function api(p: string, o: RequestInit = {}) {
  const r = await fetch("/api/v1" + p, {
    ...o,
    headers: {
      ...(o.body instanceof FormData
        ? {}
        : { "Content-Type": "application/json" }),
      ...o.headers,
    },
  });
  if (r.status === 401) {
    location.href = "/login";
    throw Error("请先登录");
  }
  const d = await r.json().catch(() => null);
  if (!d)
    throw Error(
      r.status === 413
        ? "上传文件过大，请选择10MB以内的图片。"
        : "服务器暂时无法处理请求，请稍后重试。",
    );
  if (!r.ok)
    throw Error(serviceMessage(d.error?.message || "") || "操作失败，请重试。");
  return d;
}
type Picture = { id: string; width: number; height: number; url: string };
type Job = {
  id: string;
  state: string;
  model: string;
  message: string;
  estimatedPoints: number;
  settledPoints: number | null;
  billingMode?: string | null;
  created_at: string;
  starred: boolean;
  images: Picture[];
  request: any;
};
type Ref = { id: string; name: string; url: string };
export default function PosterStudio() {
  const [caps, setCaps] = useState<any>(null),
    [model, setModel] = useState("gpt-image-2"),
    [prompt, setPrompt] = useState(""),
    [size, setSize] = useState("1024x1024"),
    [quality, setQuality] = useState("auto"),
    [customSize, setCustomSize] = useState(false),
    [refs, setRefs] = useState<Ref[]>([]),
    [rights, setRights] = useState(false),
    [jobs, setJobs] = useState<Job[]>([]),
    [filter, setFilter] = useState("all"),
    [page, setPage] = useState(1),
    [total, setTotal] = useState(0),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [uploading, setUploading] = useState(false),
    [uploadError, setUploadError] = useState(""),
    [uploadProgress, setUploadProgress] = useState(""),
    [selected, setSelected] = useState<{ image: Picture; job: Job } | null>(
      null,
    ),
    [preview, setPreview] = useState<Picture | null>(null),
    [tool, setTool] = useState("edit"),
    [instruction, setInstruction] = useState(""),
    [strokeCount, setStrokeCount] = useState(0),
    [brush, setBrush] = useState(42);
  const canvas = useRef<HTMLCanvasElement>(null),
    painting = useRef(false),
    key = useRef<{ fingerprint: string; id: string; payload: string } | null>(
      null,
    ),
    sequence = useRef(0),
    sendLock = useRef(false),
    uploadLock = useRef(false);
  const editing = !!selected,
    mj = model === "midjourney";
  const request = {
    model,
    prompt: editing
      ? tool === "variation"
        ? "参考原图探索新的构图和细节，保留核心主体。" + instruction
        : instruction
      : prompt,
    size,
    quality,
    assetIds: refs.map((x) => x.id),
    ...(selected ? { sourceImageId: selected.image.id } : {}),
    operation: editing ? tool : "generate",
    rightsConfirmed: true,
    policyVersion: caps?.policyVersion,
  };
  const [entitlements, setEntitlements] = useState<any>(null);
  const refresh = async () => {
    const version = ++sequence.current;
    try {
      const d = await api(
        "/posters/jobs?scope=" +
          (filter === "trash" ? "trash" : "active") +
          "&page=" +
          page,
      );
      const quota = await api("/memberships");
      if (version === sequence.current) {
        setEntitlements(quota);
        setJobs(d.tasks);
        setTotal(d.total);
      }
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    api("/posters/capabilities")
      .then(setCaps)
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 5000);
    return () => {
      clearInterval(t);
      sequence.current++;
    };
  }, [filter, page]);
  useEffect(() => {
    if (canvas.current && selected) {
      canvas.current.width = selected.image.width;
      canvas.current.height = selected.image.height;
    }
    setStrokeCount(0);
  }, [selected, tool]);
  async function upload(files: File[]) {
    if (!files.length || uploadLock.current) return;
    setUploadError("");
    if (!rights) {
      setUploadError("请先勾选上方素材使用权确认，再添加参考图片。");
      return;
    }
    if (refs.length + files.length + (editing ? 1 : 0) > 4) {
      setUploadError("本工作台每次最多4张参考图（包括正在修改的原图）。");
      return;
    }
    for (const file of files) {
      if (
        !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
        file.size === 0 ||
        file.size > 10 * 1024 * 1024
      ) {
        setUploadError(
          `${file.name}：请使用非空且10MB以内的PNG、JPG或WebP图片。`,
        );
        return;
      }
    }
    uploadLock.current = true;
    setUploading(true);
    setError("");
    let completed = 0;
    let currentName = "";
    try {
      for (const file of files) {
        currentName = file.name;
        setUploadProgress(
          `正在上传 ${completed + 1}/${files.length}：${file.name}`,
        );
        const f = new FormData();
        f.set("file", file);
        f.set("rightsConfirmed", "true");
        const d = await api("/assets", { method: "POST", body: f });
        setRefs((v) => [
          ...v,
          {
            id: d.assetId || d.id,
            name: file.name,
            url: "/api/v1/assets/" + (d.assetId || d.id),
          },
        ]);
        completed++;
      }
    } catch (e) {
      setUploadError(
        `${currentName} 上传失败：${(e as Error).message}${completed ? ` 已成功的${completed}张图片已保留。` : ""}`,
      );
    } finally {
      uploadLock.current = false;
      setUploading(false);
      setUploadProgress("");
    }
  }
  async function maskUpload() {
    const c = canvas.current;
    if (!c || !strokeCount) throw Error("请先涂选需要修改的区域。");
    const ctx = c.getContext("2d")!,
      pixels = ctx.getImageData(0, 0, c.width, c.height),
      out = document.createElement("canvas");
    out.width = c.width;
    out.height = c.height;
    const dest = out.getContext("2d")!,
      mask = dest.createImageData(c.width, c.height);
    for (let i = 0; i < pixels.data.length; i += 4) {
      mask.data[i] = mask.data[i + 1] = mask.data[i + 2] = 255;
      mask.data[i + 3] = pixels.data[i + 3] > 0 ? 0 : 255;
    }
    dest.putImageData(mask, 0, 0);
    const b = await new Promise<Blob>((resolve, reject) =>
      out.toBlob(
        (x) => (x ? resolve(x) : reject(Error("蒙版保存失败"))),
        "image/png",
      ),
    );
    const f = new FormData();
    f.set("file", b, "mask.png");
    f.set("rightsConfirmed", "true");
    const d = await api("/assets", { method: "POST", body: f });
    return d.assetId || d.id;
  }
  async function submit() {
    if (sendLock.current) return;
    sendLock.current = true;
    setBusy(true);
    setError("");
    try {
      if (!rights) throw Error("请先确认提示词与素材使用权。");
      if (mj) throw Error("创意图片功能筹备中，暂未开放。");
      if (!request.prompt.trim()) throw Error("请填写画面描述或修改要求。");
      const fp = JSON.stringify({ ...request, strokeCount });
      if (key.current?.fingerprint !== fp) {
        const payload = {
          ...request,
          ...(editing && tool === "mask" ? { maskId: await maskUpload() } : {}),
        };
        key.current = {
          fingerprint: fp,
          id: crypto.randomUUID(),
          payload: JSON.stringify(payload),
        };
      }
      await api("/posters/jobs", {
        method: "POST",
        headers: { "Idempotency-Key": key.current.id },
        body: key.current.payload,
      });
      key.current = null;
      setSelected(null);
      setRefs([]);
      setRights(false);
      setInstruction("");
      setFilter("all");
      setPage(1);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      sendLock.current = false;
    }
  }
  async function action(job: Job, name: string) {
    setError("");
    try {
      await api("/posters/jobs/" + job.id + "/" + name, {
        method: "POST",
        body: JSON.stringify(name === "star" ? { starred: !job.starred } : {}),
      });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function openEdit(job: Job, image: Picture) {
    setSelected({ job, image });
    setTool("edit");
    setInstruction("");
    setRefs([]);
    setRights(false);
    setModel("gpt-image-2");
    setSize(job.request.size);
    setCustomSize(!caps?.sizes?.some((s: any) => s.value === job.request.size));
    setQuality(job.request.quality);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  function paint(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!painting.current || !canvas.current) return;
    const c = canvas.current,
      r = c.getBoundingClientRect(),
      ctx = c.getContext("2d")!;
    ctx.fillStyle = "rgba(34,140,245,.55)";
    ctx.beginPath();
    ctx.arc(
      ((e.clientX - r.left) * c.width) / r.width,
      ((e.clientY - r.top) * c.height) / r.height,
      (brush * c.width) / r.width / 2,
      0,
      Math.PI * 2,
    );
    ctx.fill();
    setStrokeCount((n) => n + 1);
  }
  const canEdit = caps?.editingEnabled === true;
  return (
    <div className="poster-studio">
      <div className="poster-models" aria-label="选择图片模型">
        {(
          caps?.models || [
            { id: "gpt-image-2", name: "标准图片", enabled: true },
            { id: "midjourney", name: "创意图片（筹备中）", enabled: false },
          ]
        ).map((m: any) => (
          <button
            key={m.id}
            onClick={() => {
              setModel(m.id);
              setSelected(null);
            }}
            className={model === m.id ? "selected" : ""}
          >
            <Images size={19} />
            <span>
              <b>{m.id === "gpt-image-2" ? "标准图片" : "创意图片"}</b>
              <small>{m.enabled ? "海报与产品主视觉" : "即将开放"}</small>
            </span>
            {m.enabled ? <ArrowUpRight size={16} /> : <LockKeyhole size={15} />}
          </button>
        ))}
      </div>
      {mj ? (
        <section className="poster-mj panel">
          <div className="eyebrow">CREATIVE IMAGE · 即将开放</div>
          <h2>四个方向，从一份灵感开始。</h2>
          <p>更多创意探索方式正在准备中，开放后可在这里使用。</p>
          <div className="poster-reserved-tools">
            {[
              "四图生成与选图",
              "轻松探索变体",
              "涂选局部修改",
              "四向扩图与拉远",
              "高清放大",
            ].map((x) => (
              <span key={x}>
                <LockKeyhole size={14} />
                {x}
              </span>
            ))}
          </div>
          <p className="hint">
            该功能尚未开放，目前不会提交创作任务，也不消耗生成次数。
          </p>
          <button className="primary" onClick={() => setModel("gpt-image-2")}>
            使用 标准图片 开始创作 <ArrowUpRight size={16} />
          </button>
        </section>
      ) : (
        <>
          {editing && (
            <button
              className="poster-back"
              onClick={() => {
                setSelected(null);
                setRefs([]);
                setStrokeCount(0);
              }}
            >
              <ArrowLeft size={16} />
              返回海报创作
            </button>
          )}
          <div className={"poster-layout " + (editing ? "is-editing" : "")}>
            {editing && (
              <section className="poster-edit-preview">
                <div className="poster-canvas-wrap">
                  <img src={selected.image.url} alt="正在修改的海报" />
                  {tool === "mask" && (
                    <canvas
                      ref={canvas}
                      aria-label="涂选需要修改的区域"
                      onPointerDown={(e) => {
                        painting.current = true;
                        e.currentTarget.setPointerCapture(e.pointerId);
                        paint(e);
                      }}
                      onPointerMove={paint}
                      onPointerUp={() => (painting.current = false)}
                      onPointerCancel={() => (painting.current = false)}
                    />
                  )}
                </div>
                <p>
                  原图 {selected.image.width} × {selected.image.height} ·
                  修改会另存为新作品
                </p>
              </section>
            )}
            <section className="panel poster-form">
              <div className="poster-panel-title">
                <h2>{editing ? "让这一张，更接近你的想法" : "开始一次创作"}</h2>
                <span>01 / INPUT</span>
              </div>
              {editing && (
                <div className="poster-tools">
                  {[
                    { id: "edit", title: "文字修改", Icon: SlidersHorizontal },
                    { id: "mask", title: "局部修改", Icon: Paintbrush },
                    { id: "variation", title: "探索变体", Icon: Sparkles },
                    { id: "expand", title: "扩展构图", Icon: Maximize },
                  ].map(({ id, title, Icon }) => (
                    <button
                      key={id}
                      className={tool === id ? "active" : ""}
                      onClick={() => setTool(id)}
                    >
                      <Icon size={16} />
                      {title}
                    </button>
                  ))}
                </div>
              )}
              {editing && tool === "mask" && (
                <div className="poster-brush">
                  <label>
                    画笔{" "}
                    <input
                      type="range"
                      min="10"
                      max="120"
                      value={brush}
                      onChange={(e) => setBrush(Number(e.target.value))}
                    />
                  </label>
                  <button
                    onClick={() => {
                      const c = canvas.current;
                      if (c)
                        c.getContext("2d")?.clearRect(0, 0, c.width, c.height);
                      setStrokeCount(0);
                    }}
                  >
                    清除涂选
                  </button>
                </div>
              )}
              <label className="poster-label" htmlFor="poster-prompt">
                {editing ? "修改要求" : "画面描述"}
                <span>{(editing ? instruction : prompt).length} / 32000</span>
              </label>
              <textarea
                id="poster-prompt"
                maxLength={32000}
                rows={5}
                value={editing ? instruction : prompt}
                onChange={(e) =>
                  editing
                    ? setInstruction(e.target.value)
                    : setPrompt(e.target.value)
                }
                placeholder={
                  editing
                    ? "例如：将背景换成暖色，保留产品外形与包装文字。"
                    : "例如：一张春日茶饮海报，浅蓝天空与柔和阳光，白色茶杯居中，上方留出标题空间。标题写“把春天，泡进日常”。"
                }
              />
              <p className="hint">
                {editing
                  ? tool === "expand"
                    ? "选择新的画面尺寸，并描述向哪一侧延伸、需要补充什么内容。"
                    : "说明需要改变和保留的内容。模型编辑不保证像素级保真。"
                  : "可以描述主体、场景、风格和海报文字。生成后请核对文字与产品细节。"}
              </p>
              <label className="poster-rights">
                <input
                  type="checkbox"
                  checked={rights}
                  onChange={(e) => setRights(e.target.checked)}
                />
                我有权使用提示词与素材，同意
                <a href="/legal" target="_blank" rel="noreferrer">
                  内容规范
                </a>
                。
              </label>
              <label
                className={
                  "poster-upload " +
                  (!canEdit || !rights || uploading ? "unavailable" : "")
                }
                aria-disabled={!canEdit || !rights || uploading}
              >
                <ImagePlus size={20} />
                <span>
                  {uploading ? "正在上传…" : "添加产品 / 参考图片"}
                  <small>
                    {!canEdit
                      ? "参考图片暂未开放"
                      : !rights
                        ? "请先勾选上方素材使用权确认"
                        : "可多选，最多4张（含原图）· PNG / JPG / WebP · 每张10MB以内"}
                  </small>
                </span>
                <input
                  disabled={!canEdit || !rights || uploading}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  aria-label="添加产品或参考图片"
                  onChange={(e) => {
                    const files = Array.from(e.target.files || []);
                    e.target.value = "";
                    void upload(files);
                  }}
                />
              </label>
              {uploadProgress && (
                <p className="hint" role="status">
                  {uploadProgress}
                </p>
              )}
              {uploadError && (
                <div className="notice" role="alert">
                  {uploadError}
                </div>
              )}
              {!!refs.length && (
                <>
                  <p className="hint" role="status">
                    已添加 {refs.length} 张参考图
                    {editing ? "，另含1张原图" : ""}（最多4张）
                  </p>
                  <div className="poster-refs">
                    {refs.map((r, index) => (
                      <div key={r.id}>
                        <img src={r.url} alt={r.name} />
                        <small title={r.name}>
                          图片{index + 1} · {r.name}
                        </small>
                        <button
                          aria-label={"移除" + r.name}
                          onClick={() =>
                            setRefs((v) => v.filter((x) => x.id !== r.id))
                          }
                        >
                          <X size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              )}
              <div className="poster-settings">
                <label>
                  画面比例
                  <select
                    aria-label="画面比例"
                    value={customSize ? "custom" : size}
                    onChange={(e) => {
                      if (e.target.value === "custom") setCustomSize(true);
                      else {
                        setCustomSize(false);
                        setSize(e.target.value);
                      }
                    }}
                  >
                    {caps?.sizes?.map((s: any) => (
                      <option key={s.value} value={s.value}>
                        {s.label} · {s.value.replace("x", " × ")}
                      </option>
                    ))}
                    <option value="custom">自定义尺寸</option>
                  </select>
                </label>
                <label>
                  画质
                  <select
                    value={quality}
                    onChange={(e) => setQuality(e.target.value)}
                  >
                    {caps?.qualities?.map((q: any) => (
                      <option key={q.value} value={q.value}>
                        {q.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {customSize && (
                <div className="poster-settings">
                  <label>
                    宽度（像素）
                    <input
                      type="number"
                      min="16"
                      max="3840"
                      step="16"
                      value={size.split("x")[0]}
                      onChange={(e) =>
                        setSize(e.target.value + "x" + size.split("x")[1])
                      }
                    />
                  </label>
                  <label>
                    高度（像素）
                    <input
                      type="number"
                      min="16"
                      max="3840"
                      step="16"
                      value={size.split("x")[1]}
                      onChange={(e) =>
                        setSize(size.split("x")[0] + "x" + e.target.value)
                      }
                    />
                  </label>
                </div>
              )}
              <details className="poster-planned">
                <summary>图片尺寸与交付说明</summary>
                <p>
                  宽高均为 16 的倍数，单边不超过 3840 像素，长短边比不超过
                  3:1，总像素为 65.536 万至 829.44
                  万。常用比例会自动换算成适用尺寸。
                </p>
                <p>
                  {caps?.isDemo
                    ? "本机演示输出排版示例，素材用于参考图展示。尺寸与操作流程可体验，不代表 AI 生成或修图效果；修改另存新版本。"
                    : "云创算力提供图片生成服务。实际尺寸与画质以生成结果为准，作品上会显示实际宽高；修改图片会另存新版本。"}
                </p>
              </details>
              <p className="hint poster-billing-hint">
                优先使用注册赠送图片次数，其后使用有效套餐的 标准图片
                权益。每次请求一张，继续修改也计一次成功生成。
                <br />
                赠送可用 {entitlements?.imageAvailable ?? "—"} 次 ·{" "}
                {entitlements?.imageUnlimited
                  ? "套餐图片权益可用"
                  : "当前无可用套餐图片权益"}
              </p>
              {error && (
                <div className="notice" role="alert">
                  {error}
                </div>
              )}
              <button
                className="primary poster-submit"
                disabled={
                  busy ||
                  uploading ||
                  !caps ||
                  !entitlements ||
                  (!entitlements.imageUnlimited &&
                    entitlements.imageAvailable < 1) ||
                  !rights ||
                  !request.prompt.trim() ||
                  (editing && !canEdit)
                }
                onClick={() => void submit()}
              >
                {busy ? (
                  <Loader2 size={19} className="spin" />
                ) : (
                  <Sparkles size={19} />
                )}{" "}
                {busy ? "正在提交…" : editing ? "生成修改版" : "生成海报"}
                <ArrowUpRight size={18} />
              </button>
              <p className="poster-foot">
                云创算力将使用画面描述和所选参考图完成创作。作品私有保存，交付保留
                AI 画面标识。
              </p>
            </section>
            {!editing && (
              <section className="poster-results">
                <div className="poster-result-title">
                  <div>
                    <h2>
                      你的海报作品 <span>{total}</span>
                    </h2>
                    <p>你的灵感与作品，保存在这里。</p>
                  </div>
                  <span className="poster-live-dot">自动保存</span>
                </div>
                <div className="poster-filters">
                  {[
                    ["all", "全部"],
                    ["starred", "星标"],
                    ["trash", "回收站"],
                  ].map(([v, l]) => (
                    <button
                      key={v}
                      className={filter === v ? "active" : ""}
                      onClick={() => {
                        setFilter(v);
                        setPage(1);
                      }}
                    >
                      {l}
                    </button>
                  ))}
                </div>
                {jobs.filter((j) => filter !== "starred" || j.starred)
                  .length === 0 ? (
                  <div className="poster-empty">
                    <div className="poster-empty-frame">
                      <ImagePlus size={44} />
                      <span>YOUR NEXT VISUAL</span>
                    </div>
                    <h3>让想法，有一张好看的开场。</h3>
                    <p>
                      写下画面描述，开始你的第一张海报。
                      <br />
                      这里会保留每一次创作与修改。
                    </p>
                  </div>
                ) : (
                  <div className="poster-result-grid">
                    {jobs
                      .filter((j) => filter !== "starred" || j.starred)
                      .map((job) => (
                        <article className="poster-job" key={job.id}>
                          {job.images.length ? (
                            job.images.map((im, i) => (
                              <div key={im.id} className="poster-image-card">
                                <button
                                  className="poster-picture"
                                  onClick={() => setPreview(im)}
                                >
                                  <img
                                    src={im.url}
                                    alt={"海报作品 " + (i + 1)}
                                    loading="lazy"
                                  />
                                  <span>
                                    {im.width} × {im.height}
                                  </span>
                                </button>
                                <div className="poster-image-actions">
                                  <button
                                    disabled={!canEdit || filter === "trash"}
                                    title={canEdit ? "" : "编辑接口接通中"}
                                    onClick={() => openEdit(job, im)}
                                  >
                                    <SlidersHorizontal size={14} />
                                    {canEdit ? "继续修改" : "修改工具待接通"}
                                  </button>
                                  {filter !== "trash" && (
                                    <a href={im.url + "?attachment=1"}>
                                      <Download size={15} />
                                      下载
                                    </a>
                                  )}
                                </div>
                              </div>
                            ))
                          ) : (
                            <div className="poster-job-status">
                              {["accepted", "generating", "saving"].includes(
                                job.state,
                              ) ? (
                                <Loader2 className="spin" size={26} />
                              ) : (
                                <Images size={26} />
                              )}
                              <strong>{states[job.state] || job.state}</strong>
                              <p>
                                {serviceMessage(job.message || "") ||
                                  "正在将你的想法绘成海报，关闭页面也会继续处理。"}
                              </p>
                            </div>
                          )}
                          <div className="poster-job-info">
                            <p title={job.request.prompt}>
                              {job.request.prompt}
                            </p>
                            <div>
                              <span>
                                {states[job.state]} ·{" "}
                                {job.billingMode === "counts"
                                  ? job.state === "succeeded"
                                    ? "已使用 1 次图片权益"
                                    : job.state === "failed"
                                      ? "占用已退回"
                                      : "占用 1 次图片权益"
                                  : job.billingMode === "platform-paid"
                                    ? "平台提供"
                                    : "旧版任务"}
                              </span>
                              <div>
                                <button
                                  aria-label="复用海报描述"
                                  onClick={() => {
                                    setPrompt(job.request.prompt);
                                    setSize(job.request.size);
                                    setCustomSize(
                                      !caps?.sizes?.some(
                                        (s: any) =>
                                          s.value === job.request.size,
                                      ),
                                    );
                                    setQuality(job.request.quality);
                                    setRights(false);
                                    window.scrollTo({
                                      top: 0,
                                      behavior: "smooth",
                                    });
                                  }}
                                >
                                  <RotateCcw size={15} />
                                </button>
                                <button
                                  aria-label="星标海报"
                                  className={job.starred ? "starred" : ""}
                                  onClick={() => void action(job, "star")}
                                >
                                  <Star size={15} />
                                </button>
                                {filter === "trash" ? (
                                  <button
                                    onClick={() => void action(job, "restore")}
                                  >
                                    恢复
                                  </button>
                                ) : (
                                  <button
                                    aria-label="移入回收站"
                                    disabled={
                                      !["succeeded", "failed"].includes(
                                        job.state,
                                      )
                                    }
                                    onClick={() => void action(job, "trash")}
                                  >
                                    <Trash2 size={15} />
                                  </button>
                                )}
                              </div>
                            </div>
                            {["save_failed", "billing_pending"].includes(
                              job.state,
                            ) && (
                              <button
                                onClick={() => void action(job, "retry-save")}
                              >
                                重试保存 / 核对账单
                              </button>
                            )}
                          </div>
                        </article>
                      ))}
                  </div>
                )}
                {total > 30 && (
                  <div className="mg-pager">
                    <button
                      disabled={page === 1}
                      onClick={() => setPage((v) => v - 1)}
                    >
                      上一页
                    </button>
                    <span>第 {page} 页</span>
                    <button
                      disabled={page * 30 >= total}
                      onClick={() => setPage((v) => v + 1)}
                    >
                      下一页
                    </button>
                  </div>
                )}
                {!canEdit && (
                  <details className="poster-planned">
                    <summary>查看预留的图片修改工作台</summary>
                    <p>
                      参考图创作、文字修改、蒙版局部修改、变体、扩展构图。接口验证成功后开放；原作品会保留，修改另存为新版本。
                    </p>
                    <div className="poster-reserved-tools">
                      {["文字修改", "局部涂选", "探索变体", "扩展构图"].map(
                        (x) => (
                          <span key={x}>
                            <LockKeyhole size={14} />
                            {x}
                          </span>
                        ),
                      )}
                    </div>
                  </details>
                )}
              </section>
            )}
          </div>
        </>
      )}
      {preview && (
        <div
          className="poster-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="海报预览"
          onClick={() => setPreview(null)}
        >
          <button aria-label="关闭预览" onClick={() => setPreview(null)}>
            <X />
          </button>
          <img
            src={preview.url}
            alt="海报大图预览"
            onClick={(e) => e.stopPropagation()}
          />
          <a
            href={preview.url + "?attachment=1"}
            onClick={(e) => e.stopPropagation()}
          >
            <Download size={16} />
            下载当前图片
          </a>
        </div>
      )}
    </div>
  );
}
