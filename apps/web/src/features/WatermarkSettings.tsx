"use client";
import { serviceMessage } from "./service-brand";
import { useEffect, useState } from "react";
import { ShieldCheck, Check, Loader2 } from "lucide-react";
import { managementApi as api } from "./management-api";
export default function WatermarkSettings() {
  const [data, setData] = useState<any>(null),
    [enabled, setEnabled] = useState(false),
    [accepted, setAccepted] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  useEffect(() => {
    api("/settings/watermark")
      .then((d) => {
        setData(d);
        setEnabled(d.removeVisible);
      })
      .catch((e) => setError(e.message));
  }, []);
  async function save() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const d = await api("/settings/watermark", {
        method: "POST",
        body: JSON.stringify({
          removeVisible: enabled,
          accepted,
          policyVersion: data.policyVersion,
        }),
      });
      setData(d);
      setAccepted(false);
      setMessage(
        d.removeVisible
          ? "已保存：之后新提交的视频申请不添加画面 AI 水印；隐式标识继续保留。"
          : "已保存：之后新提交的视频添加画面 AI 水印。",
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="watermark-settings panel">
      <div className="watermark-heading">
        <ShieldCheck size={26} />
        <div>
          <h2>AI 生成内容水印管理规则</h2>
          <p>为广告制作保留干净画面，也让内容来源可追溯。</p>
        </div>
        <span className="badge">默认保留水印</span>
      </div>
      <p>
        欢迎使用观止云创TVC制作中心。在申请未添加画面显式标识的成片之前，请阅读以下规则，并主动确认你的标识义务。
      </p>
      {data ? (
        <>
          <ol className="watermark-rules">
            {data.terms.map((t: string, i: number) => (
              <li key={i}>{serviceMessage(t)}</li>
            ))}
          </ol>
          <p className="fine">
            规则版本：{data.policyVersion} · 依据{" "}
            <a
              href="https://www.cac.gov.cn/2025-03/14/c_1743654684782215.htm"
              target="_blank"
              rel="noreferrer"
            >
              《人工智能生成合成内容标识办法》
            </a>{" "}
            · <a href="/legal">平台使用约定</a> ·{" "}
            <a href="/privacy">隐私说明</a>
          </p>
          <div className="watermark-toggle-row">
            <div>
              <h3>去 AI 画面水印</h3>
              <p>仅对保存设置后新提交的视频生效，不修改已有作品。</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label="去 AI 画面水印"
              className={"watermark-switch " + (enabled ? "on" : "")}
              disabled={busy}
              onClick={() => {
                setEnabled(!enabled);
                setAccepted(false);
                setMessage("");
              }}
            >
              <span />
            </button>
          </div>
          {enabled && (
            <label className="check">
              <input
                type="checkbox"
                checked={accepted}
                disabled={busy}
                onChange={(e) => setAccepted(e.target.checked)}
              />
              <span>
                我主动申请不添加画面 AI
                水印，已阅读上述规则，并承诺公开发布时主动声明并使用发布平台的
                AI 标识功能，保留文件隐式标识，同意必要日志至少保留六个月。
              </span>
            </label>
          )}
          <div className="watermark-save">
            <span className="fine">
              当前已保存：
              {data.removeVisible ? "不添加画面水印" : "保留画面水印"}
              <br />
              设置本身不收费，视频按成功生成次数使用。
            </span>
            <button
              className="primary"
              disabled={busy || (enabled && !accepted)}
              onClick={save}
            >
              {busy ? (
                <Loader2 className="spin" size={17} />
              ) : (
                <Check size={17} />
              )}
              保存设置
            </button>
          </div>
        </>
      ) : (
        !error && <p>正在读取账户设置…</p>
      )}
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
export function WatermarkAudit() {
  const [data, setData] = useState<any>(null),
    [page, setPage] = useState(1),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setData(null);
    setError("");
    api("/junbujian/watermark-events?page=" + page)
      .then((d) => {
        if (active) setData(d);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [page]);
  const names: Record<string, string> = {
    enabled: "开启并确认规则",
    disabled: "关闭去水印",
    task_requested: "任务申请",
    output_saved: "成片校验入库",
    file_served: "预览 / 下载交付",
  };
  return (
    <section className="panel mg-panel">
      <h2>AI 水印合规记录</h2>
      <p>
        用户主动申请、任务设置、成片校验和文件提供均留痕。日志至少保留六个月，应用内不提供提前删除；修改开关不影响已经提交的任务。
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!data && !error ? (
        <p>正在读取…</p>
      ) : (
        data && (
          <>
            <div className="mg-table-wrap">
              <table className="mg-table">
                <thead>
                  <tr>
                    <th>用户</th>
                    <th>操作</th>
                    <th>任务</th>
                    <th>规则版本</th>
                    <th>记录时间</th>
                    <th>至少保留至</th>
                  </tr>
                </thead>
                <tbody>
                  {data.events.map((e: any) => (
                    <tr key={e.id}>
                      <td>
                        {e.subject_name}
                        <small>{e.owner_id.slice(0, 8)}</small>
                      </td>
                      <td>{names[e.event] || e.event}</td>
                      <td>{e.task_id || "—"}</td>
                      <td>{e.policy_version}</td>
                      <td>{new Date(e.created_at).toLocaleString("zh-CN")}</td>
                      <td>
                        {new Date(e.retain_until).toLocaleDateString("zh-CN")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!data.events.length && (
              <p className="fine">
                暂无记录。用户保存去水印申请后，记录会显示在这里。
              </p>
            )}
            <div className="mg-pager">
              <button
                disabled={page === 1}
                onClick={() => setPage((p) => p - 1)}
              >
                上一页
              </button>
              <span>第 {page} 页</span>
              <button
                disabled={!data.hasMore}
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
