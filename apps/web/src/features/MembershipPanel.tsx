"use client";
import { useEffect, useState } from "react";
import { managementApi as api } from "./management-api";
import OffersDialog from "./OffersDialog";
const date = (v: string | null) =>
  v ? new Date(v).toLocaleString("zh-CN") : "永久有效";
export function EntitlementCards({
  data,
  showTable = true,
}: {
  data: any;
  showTable?: boolean;
}) {
  return (
    <>
      <div className="membership-grid">
        <div className="membership-card">
          <h3>视频可用次数</h3>
          <strong>{data.videoAvailable} 次</strong>
          <p className="fine">
            进行中占用 {data.videoReserved} 次；所有规格成功生成一条扣一次。
          </p>
        </div>
        <div className="membership-card">
          <h3>标准图片权益</h3>
          <strong>赠送剩余 {data.imageAvailable} 次</strong>
          <p>
            {data.imageUnlimited
              ? "套餐内全包可用"
              : "当前没有可用的套餐图片权益"}
          </p>
          <p className="fine">
            先用注册赠送，再用套餐。套餐到期或视频次数用完，套餐图片权益结束。
          </p>
        </div>
      </div>
      {showTable && (
        <div className="membership-table-wrap">
          <table className="membership-table">
            <thead>
              <tr>
                <th>权益来源</th>
                <th>视频总数 / 已用 / 占用 / 可用</th>
                <th>图片已用</th>
                <th>到期时间</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {data.grants.map((g: any) => (
                <tr key={g.id}>
                  <td>{g.title}</td>
                  <td>
                    {g.video_total} / {g.video_used} / {g.video_reserved} /{" "}
                    {g.valid
                      ? Math.max(
                          0,
                          g.video_total - g.video_used - g.video_reserved,
                        )
                      : 0}
                  </td>
                  <td>
                    {g.image_used}
                    {g.image_total !== null
                      ? ` / ${g.image_total}`
                      : "（套餐内全包）"}
                  </td>
                  <td>{date(g.expires_at)}</td>
                  <td>
                    {g.revoked_at
                      ? "已停用"
                      : !g.valid
                        ? "未生效或已到期"
                        : g.kind === "package" && g.video_used === g.video_total
                          ? "视频次数已用完"
                          : "有效"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!data.grants.length && (
        <p className="muted">尚未开通次数权益，请联系管理员。</p>
      )}
    </>
  );
}
export default function MembershipPanel() {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState("");
  const [media, setMedia] = useState("all"),
    [since, setSince] = useState("");
  useEffect(() => {
    const load = () =>
      api("/memberships")
        .then(setData)
        .catch((e) => setError(e.message));
    void load();
    const id = setInterval(load, 5000);
    return () => clearInterval(id);
  }, []);
  return (
    <section className="membership-card">
      <h2>我的套餐与次数</h2>
      <OffersDialog label="查看套餐 / 联系开通" />
      <p>
        注册赠送和管理员赠送的视频次数永久有效，优先消耗。套餐由管理员开通，没有在线支付，套餐剩余次数到期失效。
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {data && (
        <>
          <EntitlementCards data={data} />
          <details>
            <summary>最近的次数记录（最多50条）</summary>
            <div className="usage-filters">
              <label>
                制作类型
                <select
                  value={media}
                  onChange={(e) => setMedia(e.target.value)}
                >
                  <option value="all">全部</option>
                  <option value="video">视频</option>
                  <option value="image">图片</option>
                </select>
              </label>
              <label>
                起始日期
                <input
                  type="date"
                  value={since}
                  onChange={(e) => setSince(e.target.value)}
                />
              </label>
              <button
                type="button"
                onClick={() => {
                  setMedia("all");
                  setSince("");
                }}
              >
                重置筛选
              </button>
            </div>
            <div className="membership-table-wrap">
              <table className="membership-table">
                <thead>
                  <tr>
                    <th>类型</th>
                    <th>状态</th>
                    <th>时间</th>
                  </tr>
                </thead>
                <tbody>
                  {data.events
                    ?.filter(
                      (e: any) =>
                        (media === "all" || e.media === media) &&
                        (!since ||
                          new Date(e.updated_at) >=
                            new Date(since + "T00:00:00")),
                    )
                    .map((e: any) => (
                      <tr key={e.task_id}>
                        <td>
                          {e.media === "video" ? "视频" : "标准图片"} · 1 次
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
                        <td>{date(e.updated_at)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
              {!data.events?.some(
                (e: any) =>
                  (media === "all" || e.media === media) &&
                  (!since ||
                    new Date(e.updated_at) >= new Date(since + "T00:00:00")),
              ) && <p className="muted">暂无符合条件的使用记录。</p>}
            </div>
          </details>
        </>
      )}
    </section>
  );
}
