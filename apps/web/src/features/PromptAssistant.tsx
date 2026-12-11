"use client";
import { serviceMessage } from "./service-brand";
import { useEffect, useRef, useState } from "react";
import { Aperture, Sparkles, Loader2, RotateCcw } from "lucide-react";
import { VIDEO_PROMPT_MAX_LENGTH } from "../../../../packages/contracts/src/prompt";
type Suggestion = { prompt: string; changes: string[]; warnings: string[] };
export default function PromptAssistant({
  prompt,
  context,
  disabled,
  onApply,
}: {
  prompt: string;
  context: Record<string, unknown>;
  disabled: boolean;
  onApply: (value: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState<{
    original: string;
    result: Suggestion;
  } | null>(null);
  const request = useRef<AbortController | null>(null);
  const { rightsConfirmed: _rights, ...parameters } = context;
  const fingerprint = JSON.stringify({ ...parameters, prompt });
  const latest = useRef({ fingerprint, disabled });
  latest.current = { fingerprint, disabled };
  useEffect(() => () => request.current?.abort(), []);

  async function optimize() {
    if (request.current || disabled) return;
    if (!prompt.trim()) {
      setError("请先在画面描述中写下产品和创意。");
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/v1/prompts/optimize", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(270000),
        ]),
        body: JSON.stringify({
          input: { ...context, prompt },
          direction: "按 TVC 广告结构优化，保留用户已有品牌、产品事实和台词。",
          lockedText: "",
        }),
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(
          response.status === 401
            ? "登录已过期，请重新登录工作台。"
            : serviceMessage(data.error?.message || "") ||
                "优化失败，请稍后重试。",
        );
      if (
        typeof data.prompt !== "string" ||
        !data.prompt.trim() ||
        data.prompt.length > VIDEO_PROMPT_MAX_LENGTH ||
        !Array.isArray(data.changes) ||
        !Array.isArray(data.warnings) ||
        ![...data.changes, ...data.warnings].every((x) => typeof x === "string")
      )
        throw new Error("优化结果格式或长度异常，画面描述已保留，请重试。");
      if (controller.signal.aborted) return;
      // Never overwrite edits or apply a result to a different generation setup.
      if (
        latest.current.fingerprint !== fingerprint ||
        latest.current.disabled
      ) {
        setNotice(
          "你已修改描述、参数或正在提交视频，本次结果未覆盖当前内容。需要时可重新优化。",
        );
        return;
      }
      setRevision({ original: prompt, result: data });
      onApply(data.prompt);
      setNotice("已优化并填入画面描述，你可以继续编辑或直接创作。");
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(
        e instanceof Error && !["TimeoutError", "AbortError"].includes(e.name)
          ? e.message
          : "优化暂未返回，画面描述已保留，请稍后重试。",
      );
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const canRestore = revision !== null && prompt === revision.result.prompt;
  return (
    <div className="prompt-editor">
      <div className="prompt-editor-heading">
        <label htmlFor="prompt">画面描述</label>
        <button
          type="button"
          className="prompt-inline-optimize"
          disabled={disabled || busy}
          onClick={optimize}
          title="可选，免费优化后直接填入画面描述；不会自动生成视频"
        >
          {busy ? (
            <Loader2 size={14} className="spin" />
          ) : (
            <Sparkles size={14} />
          )}
          {busy ? "正在优化…" : "帮你优化提示词"}
        </button>
        <span className="prompt-character-count">
          {prompt.length} / {VIDEO_PROMPT_MAX_LENGTH}
        </span>
      </div>
      <textarea
        id="prompt"
        value={prompt}
        maxLength={VIDEO_PROMPT_MAX_LENGTH}
        onChange={(e) => {
          setNotice("");
          setError("");
          onApply(e.target.value);
        }}
        aria-describedby="prompt-editor-hint"
        placeholder="例如：晨光穿过玻璃，一缕水汽缓缓升起。镜头从桌面低角度向前推进，画面安静、柔和。"
      />
      <div className="prompt-hint" id="prompt-editor-hint">
        <Aperture size={14} />
        可直接创作；优化可选，免费且不消耗生成次数。
      </div>
      <div className="prompt-editor-status" role="status" aria-live="polite">
        {busy ? "正在优化，可继续编辑；结果返回时会核对当前内容。" : notice}
      </div>
      {error && (
        <p role="alert" className="prompt-assistant-error">
          {error}
        </p>
      )}
      {canRestore && (
        <div className="prompt-editor-revision">
          <button
            type="button"
            disabled={busy || disabled}
            onClick={() => {
              onApply(revision.original);
              setRevision(null);
              setNotice("已恢复优化前的画面描述。");
              setError("");
            }}
          >
            <RotateCcw size={13} />
            恢复原稿
          </button>
          <details>
            <summary>优化说明</summary>
            <ul>
              {[...revision.result.changes, ...revision.result.warnings].map(
                (x, i) => (
                  <li key={i}>{x}</li>
                ),
              )}
            </ul>
          </details>
        </div>
      )}
    </div>
  );
}
