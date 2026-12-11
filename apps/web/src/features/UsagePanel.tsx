"use client";
import { useEffect, useState } from "react";
import { managementApi as api } from "./management-api";
export function Pager({
  page,
  total,
  limit = 20,
  onPage,
}: {
  page: number;
  total: number;
  limit?: number;
  onPage: (p: number) => void;
}) {
  return (
    <div className="mg-pager">
      <span>
        共 {total} 条 · 第 {page} / {Math.max(1, Math.ceil(total / limit))} 页
      </span>
      <button disabled={page <= 1} onClick={() => onPage(page - 1)}>
        上一页
      </button>
      <button disabled={page * limit >= total} onClick={() => onPage(page + 1)}>
        下一页
      </button>
    </div>
  );
}
export default function UsagePanel({
  admin = false,
  userId = "",
  revision = 0,
}: {
  admin?: boolean;
  userId?: string;
  revision?: number;
}) {
  const [data, setData] = useState<any>(null),
    [page, setPage] = useState(1),
    [error, setError] = useState("");
  useEffect(() => setPage(1), [userId]);
  useEffect(() => {
    let live = true;
    const load = () =>
      api(
        `${admin ? "/junbujian" : "/billing"}/usage?page=${page}${userId ? "&userId=" + encodeURIComponent(userId) : ""}`,
      )
        .then((d) => {
          if (live) {
            setData(d);
            setError("");
          }
        })
        .catch((e) => {
          if (live) setError(e.message);
        });
    void load();
    const id = setInterval(load, 5000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [admin, userId, page, revision]);
  const count = (media: string, state: string) =>
    data?.summary.find((s: any) => s.media === media && s.state === state)?.n ??
    0;
  return (
    <section className="membership-card">
      <h2>{admin ? "生成次数统计" : "我的使用记录"}</h2>
      <p className="fine">
        视频所有规格成功生成一条扣一次；图片区分注册赠送和套餐权益。占用中的任务明确失败后退回。
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="stats">
        {[
          ["video", "视频"],
          ["image", "标准图片"],
        ].map(([key, label]) => (
          <div key={key}>
            <span>{label} 已完成</span>
            <strong>{count(key, "settled")} 次</strong>
            <small>
              占用 {count(key, "reserved")} 次 · 已退回 {count(key, "released")}{" "}
              次
            </small>
          </div>
        ))}
      </div>
      <div className="membership-table-wrap">
        <table className="membership-table">
          <thead>
            <tr>
              <th>用户</th>
              <th>任务类型</th>
              <th>权益来源</th>
              <th>状态</th>
              <th>时间</th>
            </tr>
          </thead>
          <tbody>
            {data?.entries.map((e: any) => (
              <tr key={e.task_id}>
                <td>{e.name}</td>
                <td>
                  {e.media === "video" ? "视频" : "标准图片"} · 1 次
                  <small>{e.task_id.slice(0, 8)}</small>
                </td>
                <td>
                  {e.source_title}
                  {e.media === "image" && e.kind === "package"
                    ? "（套餐内全包）"
                    : ""}
                </td>
                <td>
                  {
                    {
                      reserved: "占用中",
                      settled: "已完成",
                      released: "已退回",
                    }[e.state as string]
                  }
                </td>
                <td>{new Date(e.updated_at).toLocaleString("zh-CN")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data && !data.entries.length && <p>暂无次数记录。</p>}
      <Pager page={page} total={data?.total || 0} onPage={setPage} />
    </section>
  );
}
