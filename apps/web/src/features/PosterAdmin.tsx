"use client";
import { serviceMessage } from "./service-brand";
import { useEffect, useState } from "react";
import { managementApi as api } from "./management-api";
import { Pager } from "./UsagePanel";
export default function PosterAdmin() {
  const [data, setData] = useState<any>(null),
    [page, setPage] = useState(1),
    [error, setError] = useState(""),
    [target, setTarget] = useState<string | null>(null),
    [reason, setReason] = useState(""),
    [events, setEvents] = useState<any[] | null>(null),
    [eventTask, setEventTask] = useState(""),
    [busy, setBusy] = useState(false);
  async function load() {
    try {
      setData(await api("/junbujian/posters/jobs?page=" + page));
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 6000);
    return () => clearInterval(t);
  }, [page]);
  return (
    <div className="mg-stack">
      <article className="panel mg-panel">
        <h2>海报任务与异常核对</h2>
        <p className="hint">
          海报制作由云创算力提供生成服务，创意图片暂未开放。新海报任务使用注册赠送或有效套餐的图片权益，通道费用由平台承担。结果保存服务端，交付保留
          AI 画面标识。
        </p>
        <p className="hint">
          “待核对”不会自动重新生成。请根据请求编号与时间核对云创算力服务记录、结果和日志；关闭异常任务不会取消或退还上游费用。
        </p>
        {error && (
          <p className="notice" role="alert">
            {error}
          </p>
        )}
        <div className="mg-table-wrap">
          <table className="mg-table">
            <thead>
              <tr>
                <th>用户 / 任务</th>
                <th>状态 / 通道请求编号</th>
                <th>权益使用</th>
                <th>作品 / 操作</th>
              </tr>
            </thead>
            <tbody>
              {data?.tasks.map((t: any) => (
                <tr key={t.id}>
                  <td>
                    {t.user_name}
                    <small>{t.id}</small>
                    <small>
                      {new Date(t.created_at).toLocaleString("zh-CN")}
                    </small>
                  </td>
                  <td>
                    {
                      (
                        {
                          accepted: "等待生成",
                          generating: "生成中",
                          saving: "保存中",
                          succeeded: "已完成",
                          failed: "失败",
                          submission_unknown: "待核对",
                          save_failed: "保存待恢复",
                          billing_pending: "账单待核对",
                        } as any
                      )[t.state]
                    }
                    <small>{serviceMessage(t.message || "")}</small>
                    <small>{t.upstream_request_id || "尚无通道请求编号"}</small>
                  </td>
                  <td>
                    {t.billingMode === "counts"
                      ? t.state === "succeeded"
                        ? "已使用1次图片权益"
                        : t.state === "failed"
                          ? "占用已退回"
                          : "占用1次图片权益"
                      : "旧版任务"}
                  </td>
                  <td>
                    <button
                      onClick={async () => {
                        try {
                          const d = await api(
                            "/junbujian/posters/jobs/" + t.id + "/events",
                          );
                          setEvents(d.events);
                          setEventTask(t.id);
                        } catch (e) {
                          setError((e as Error).message);
                        }
                      }}
                    >
                      查看日志
                    </button>
                    {!t.deleted_at &&
                      t.images.map((i: any) => (
                        <a
                          key={i.id}
                          href={i.url + "?attachment=1"}
                          target="_blank"
                          rel="noreferrer"
                        >
                          下载 {i.width}×{i.height}{" "}
                        </a>
                      ))}
                    {["submission_unknown", "billing_pending"].includes(
                      t.state,
                    ) && (
                      <button
                        onClick={() => {
                          setTarget(t.id);
                          setReason("");
                        }}
                      >
                        {t.billingMode === "platform-paid"
                          ? "核对并关闭任务"
                          : "核对并退回预留"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager
          page={page}
          total={data?.total || 0}
          limit={30}
          onPage={setPage}
        />
      </article>
      {events && (
        <article className="panel mg-panel">
          <h2>海报任务日志</h2>
          <p className="hint">{eventTask} · 最近100条 · 新到旧</p>
          <button onClick={() => setEvents(null)}>收起</button>
          <div className="mg-table-wrap">
            <table className="mg-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>事件</th>
                  <th>记录</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e, i) => (
                  <tr key={i}>
                    <td>{new Date(e.created_at).toLocaleString("zh-CN")}</td>
                    <td>{e.state}</td>
                    <td>{JSON.stringify(e.details)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>
      )}
      {target && (
        <article className="panel mg-panel">
          <h2>
            {data?.tasks.find((t: any) => t.id === target)?.billingMode ===
            "platform-paid"
              ? "核对并关闭异常任务"
              : "核对并关闭异常任务"}
          </h2>
          <p>任务：{target}</p>
          <label>
            核对依据（必填）
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={500}
              placeholder="填写已核对的通道结果与费用；若平台承担费用，请写明原因。"
            />
          </label>
          <div className="mg-actions">
            <button
              disabled={busy || reason.trim().length < 5}
              onClick={async () => {
                setBusy(true);
                try {
                  await api("/junbujian/posters/jobs/" + target + "/release", {
                    method: "POST",
                    body: JSON.stringify({ reason }),
                  });
                  setTarget(null);
                  await load();
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              确认退回并记录日志
            </button>
            <button disabled={busy} onClick={() => setTarget(null)}>
              取消
            </button>
          </div>
        </article>
      )}
    </div>
  );
}
