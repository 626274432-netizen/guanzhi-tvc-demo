"use client";
import { useEffect, useRef, useState } from "react";
import type {
  OfferCatalog,
  OfferDisplay,
} from "../../../../packages/contracts/src/offers";
import { managementApi as api } from "./management-api";

export default function OfferDisplayAdmin() {
  const [data, setData] = useState<OfferCatalog | null>(null);
  const [display, setDisplay] = useState<OfferDisplay | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>();
  const [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false),
    [reading, setReading] = useState(false);
  const lock = useRef(false),
    fileInput = useRef<HTMLInputElement>(null);
  const pending = useRef<{ body: string; key: string } | null>(null);
  async function load() {
    const value = (await api("/junbujian/offers")) as OfferCatalog;
    setData(value);
    setDisplay(value.display);
    setQrDataUrl(undefined);
    if (fileInput.current) fileInput.current.value = "";
  }
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, []);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!display || !data || lock.current || reading) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    const body = JSON.stringify({
      display,
      revision: data.revision,
      qrDataUrl,
    });
    if (pending.current?.body !== body)
      pending.current = { body, key: crypto.randomUUID() };
    try {
      await api("/junbujian/offers", {
        method: "POST",
        headers: { "Idempotency-Key": pending.current.key },
        body,
      });
      await load();
      pending.current = null;
      setNotice(
        "前台展示设置已保存，下次打开弹窗时生效。操作已记录到管理日志。",
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  function field<K extends keyof OfferDisplay>(key: K, value: OfferDisplay[K]) {
    setDisplay((d) => (d ? { ...d, [key]: value } : d));
  }
  return (
    <details className="membership-card offer-admin">
      <summary>前台展示与联系方式</summary>
      <p>
        设置“注册福利与套餐服务”弹窗。套餐与赠送次数自动读取本页的实际配置，客户套餐开通仍在用户管理操作。
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {!display && !error && <p>正在加载展示设置…</p>}
      <button
        type="button"
        disabled={busy || reading}
        onClick={() => {
          setError("");
          load().catch((e) => setError(e.message));
        }}
      >
        重新加载设置
      </button>
      {display && data && (
        <form onSubmit={save}>
          <fieldset disabled={busy || reading}>
            <label className="offer-admin-check">
              <input
                type="checkbox"
                checked={display.enabled}
                onChange={(e) => field("enabled", e.target.checked)}
              />
              显示套餐弹窗及入口
            </label>
            <label className="offer-admin-check">
              <input
                type="checkbox"
                checked={display.autoOpen}
                onChange={(e) => field("autoOpen", e.target.checked)}
              />
              每次进入登录／注册页时自动展示
            </label>
            <p className="fine">
              用户关闭后可正常操作；切换登录／注册选项卡不重复弹出，重新进入或刷新页面时再次展示。
            </p>
            <div className="offer-admin-fields">
              <label>
                联系名称
                <input
                  required
                  maxLength={50}
                  value={display.contactName}
                  onChange={(e) => field("contactName", e.target.value)}
                />
              </label>
              <label>
                联系电话
                <input
                  required
                  type="tel"
                  maxLength={25}
                  value={display.phone}
                  onChange={(e) => field("phone", e.target.value)}
                />
              </label>
            </div>
            <label>
              咨询区标题
              <input
                required
                maxLength={80}
                value={display.headline}
                onChange={(e) => field("headline", e.target.value)}
              />
            </label>
            <label>
              套餐咨询与商务合作文案
              <textarea
                required
                rows={4}
                maxLength={600}
                value={display.description}
                onChange={(e) => field("description", e.target.value)}
              />
            </label>
            <label>
              微信二维码（JPG / PNG，不超过 2MB）
              <input
                ref={fileInput}
                type="file"
                accept="image/jpeg,image/png"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setError("");
                  setNotice("");
                  if (
                    !["image/jpeg", "image/png"].includes(file.type) ||
                    file.size > 2 * 1024 * 1024
                  ) {
                    setError("请上传不超过 2MB 的 JPG 或 PNG 图片。");
                    e.target.value = "";
                    return;
                  }
                  setReading(true);
                  const reader = new FileReader();
                  reader.onload = () => {
                    setQrDataUrl(String(reader.result));
                    setReading(false);
                  };
                  reader.onerror = () => {
                    setError("图片读取失败，请重新选择。");
                    setReading(false);
                  };
                  reader.readAsDataURL(file);
                }}
              />
            </label>
            <img
              className="offer-admin-preview"
              src={qrDataUrl || data.qrUrl}
              alt="当前微信二维码预览"
            />
            <p className="fine">
              {qrDataUrl
                ? "新二维码尚未保存，请确认可扫码后保存。"
                : "原图展示，保留二维码白边；不裁切、不重新生成。"}
            </p>
            <button type="submit">
              {busy ? "正在保存…" : "保存前台展示设置"}
            </button>
          </fieldset>
        </form>
      )}
    </details>
  );
}
