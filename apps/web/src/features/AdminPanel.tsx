"use client";
import { accountActionNames, AccountAuditDetails } from "./UserAccountAdmin";
import { WatermarkAudit } from "./WatermarkSettings";
import { useEffect, useState } from "react";
import { managementApi as api } from "./management-api";
import UsagePanel, { Pager } from "./UsagePanel";
const actions: Record<string, string> = {
  create: "创建用户",
  status: "变更账号状态",
  reset: "重置访问码",
  credits: "历史账户调整",
  pricing: "历史规则调整",
  offer_display_updated: "修改前台套餐展示与联系方式",
  membership_settings: "修改注册设置",
  membership_plan: "编辑套餐",
  membership_planStatus: "上架或下架套餐",
  membership_planDelete: "删除套餐模板",
  membership_restore: "恢复用户套餐",
  membership_grant: "开通套餐",
  membership_giftVideo: "赠送视频条数",
  membership_adjust: "调整用户套餐",
  membership_revoke: "停用用户套餐",
  generationAccess: "调整真实生成权限",
  invitationSettings: "调整邀请账号容量",
};
export default function AdminPanel({
  role,
  overview,
  onChange,
  section,
}: {
  section?: string;
  role?: string;
  overview: any;
  onChange: () => Promise<void>;
}) {
  const tab = section || "overview";
  const [page, setPage] = useState(1),
    [error, setError] = useState(""),
    [audit, setAudit] = useState<any>(null);
  useEffect(() => {
    let live = true;
    if (role === "admin" && tab === "audit")
      api("/junbujian/audit?page=" + page)
        .then((d) => {
          if (live) setAudit(d);
        })
        .catch((e) => {
          if (live) setError(e.message);
        });
    return () => {
      live = false;
    };
  }, [role, tab, page]);
  if (role && role !== "admin")
    return (
      <article className="panel mg-panel">
        <h2>仅管理员可访问</h2>
        <p>你的账户可以在“我的用量”查看自己的额度和任务记录。</p>
        <a href="/billing">查看我的用量 →</a>
      </article>
    );
  if (!role) return <p>正在验证管理员身份…</p>;
  return (
    <section className="mg-stack">
      {(!section || section === "overview") && (
        <>
          <div className="stats">
            {[
              [
                "服务模式",
                overview?.provider === "mock" ? "模拟体验" : "云创算力",
              ],
              ["后台任务", overview?.workerOnline ? "运行中" : "等待心跳"],
              ["任务总数", overview?.taskCount ?? "—"],
              ["真实收款", "未开通"],
            ].map(([k, v]) => (
              <div key={k}>
                <span>{k}</span>
                <strong>{v}</strong>
              </div>
            ))}
          </div>
          <div className="mg-services">
            <article className="panel mg-panel">
              <h2>云创算力 · 服务状态</h2>
              <p>
                {overview?.isDemo ? (
                  "演示处理器已启用 · 外部模型连接已关闭"
                ) : (
                  <>
                    密钥配置：
                    {overview?.keyConfigured ? "已保存到服务端" : "尚未配置"} ·
                    真实成片验证：
                    {overview?.officialVerified ? "已生成并保存" : "尚未完成"}
                  </>
                )}
              </p>
              <p>
                {overview?.isDemo
                  ? "使用独立数据库和示例素材，不需要 API Key。生成、用量和日志仅用于本机演示。"
                  : "视频与文字密钥由管理员在服务端私有配置中维护，不会在页面显示。配置变更后需要重启服务。"}
              </p>
              <p className="fine">
                次数规则见“套餐与注册”。模型费用由平台通道账户支付，网站没有在线支付。
              </p>
            </article>
            <article className="panel mg-panel">
              <h2>TVC 提示词助手 · 平台承担费用</h2>
              <p>
                云创算力 · 已调用 {overview?.promptUsage?.requests ?? 0} 次 ·
                成功 {overview?.promptUsage?.succeeded ?? 0} 次
              </p>
              <p>
                输入 {overview?.promptUsage?.input_tokens ?? 0} tokens · 输出{" "}
                {overview?.promptUsage?.output_tokens ?? 0} tokens ·
                已知用量估算 ¥
                {Number(
                  overview?.promptUsage?.estimated_cost_yuan || 0,
                ).toFixed(6)}
              </p>
              <p className="fine">
                用户免费使用提示词优化。以下为内部运行统计，未取得可核实成本的请求{" "}
                {overview?.promptUsage?.unpriced ?? 0}{" "}
                次，不计作零成本。每人每分钟最多 3 次、每天 30 次。
              </p>
            </article>
          </div>
        </>
      )}
      {tab === "watermark" && <WatermarkAudit />}
      {error && (
        <div className="notice" role="alert">
          {error}
        </div>
      )}
      {tab === "usage" && <UsagePanel admin />}
      {tab === "audit" && (
        <article className="panel mg-panel">
          <h2>管理员操作记录</h2>
          <p className="muted">
            记录谁在什么时间对谁做了什么，以及变更原因。密码和会话凭据不会写入流水。
          </p>
          <div className="mg-table-wrap">
            <table className="mg-table">
              <thead>
                <tr>
                  <th>时间 / 经办人</th>
                  <th>操作 / 对象</th>
                  <th>原因与变更</th>
                </tr>
              </thead>
              <tbody>
                {audit?.entries.map((e: any) => (
                  <tr key={e.id}>
                    <td>
                      {new Date(e.created_at).toLocaleString("zh-CN")}
                      <small>{e.actor_name}</small>
                    </td>
                    <td>
                      {actions[e.action] ||
                        accountActionNames[e.action] ||
                        e.action}
                      <small>{e.target_name || "全局规则"}</small>
                    </td>
                    <td>
                      {e.action.startsWith("account_") ? (
                        <AccountAuditDetails entry={e} />
                      ) : (
                        e.details.reason || e.details.after?.reason
                      )}
                      {e.action.startsWith("membership_") && (
                        <details>
                          <summary>查看变更记录</summary>
                          <pre
                            style={{
                              whiteSpace: "pre-wrap",
                              maxWidth: 540,
                              overflowWrap: "anywhere",
                            }}
                          >
                            {JSON.stringify(e.details, null, 2)}
                          </pre>
                        </details>
                      )}
                      {e.details.to && (
                        <small>
                          {e.details.to === "active" ? "恢复正常" : "已停用"}
                        </small>
                      )}
                      {"videoLimit" in e.details && (
                        <small>
                          视频总条数：{e.details.videoLimit ?? "不限"} ·
                          真实生成
                          {e.details.realGenerationEnabled
                            ? "已开启"
                            : "已关闭"}
                        </small>
                      )}
                      {"maxAccounts" in e.details && (
                        <small>
                          账号总容量：{e.details.maxAccounts ?? "不限"}
                        </small>
                      )}
                    </td>
                  </tr>
                ))}
                {!audit?.entries.length && (
                  <tr>
                    <td colSpan={3}>暂无记录</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <Pager page={page} total={audit?.total || 0} onPage={setPage} />
        </article>
      )}
      {tab === "reports" && (
        <article className="panel mg-panel">
          <h2>用户反馈与删除申请</h2>
          <p className="muted">
            当前仅收集申请，实际处理仍需人工执行并记录；收到申请不表示已删除数据。
          </p>
          {overview?.reports?.length ? (
            overview.reports.map((r: any) => (
              <div className="report-row" key={r.id}>
                <small>
                  {new Date(r.created_at).toLocaleString("zh-CN")} ·{" "}
                  {r.kind === "deletion" ? "删除申请" : "反馈"}
                </small>
                <p>{r.message}</p>
                <span className="badge">已收到 · 待人工处理</span>
              </div>
            ))
          ) : (
            <p>暂无反馈。</p>
          )}
        </article>
      )}
    </section>
  );
}
