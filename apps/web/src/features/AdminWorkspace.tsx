"use client";
import { serviceMessage } from "./service-brand";
import MembershipAdmin from "./MembershipAdmin";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  LayoutDashboard,
  Users,
  BarChart3,
  Receipt,
  ShieldCheck,
  ScrollText,
  Activity,
  MessageSquare,
  ArrowUpRight,
  LogOut,
} from "lucide-react";
import { BrandSignature } from "./Brand";
import PosterAdmin from "./PosterAdmin";
import AdminPanel from "./AdminPanel";
import { managementApi as api } from "./management-api";
import { Pager } from "./UsagePanel";
const modules = [
  ["overview", "运行总览", LayoutDashboard, "查看服务状态和平台模型用量。"],
  [
    "users",
    "用户管理",
    Users,
    "管理账号、手动开通或删减套餐，以及赠送视频条数。",
  ],
  [
    "memberships",
    "套餐与注册",
    Receipt,
    "配置套餐模板、注册开关和首次注册赠送规则。",
  ],
  [
    "usage",
    "全平台用量",
    BarChart3,
    "查看视频和图片的使用次数、占用与退回记录。",
  ],
  ["watermark", "水印合规", ShieldCheck, "查看申请、确认、成片与交付留痕。"],
  ["audit", "操作日志", ScrollText, "追踪用户、权限和套餐的管理操作。"],
  ["posters", "海报任务", Activity, "管理海报生成、图片交付与费用核对。"],
  ["tasks", "任务日志", Activity, "查看生成状态、保存结果和最近的任务事件。"],
  [
    "reports",
    "用户反馈",
    MessageSquare,
    "集中查看用户提交的问题与数据处理申请。",
  ],
] as const;
export default function AdminWorkspace({
  section = "overview",
}: {
  section?: string;
}) {
  const [me, setMe] = useState<any>(null),
    [overview, setOverview] = useState<any>(null),
    [error, setError] = useState("");
  const refresh = useCallback(async () => {
    const [u, o] = await Promise.all([
      api("/junbujian/me"),
      api("/junbujian/overview"),
    ]);
    setMe(u);
    setOverview(o);
    setError("");
  }, []);
  useEffect(() => {
    refresh().catch((e) => setError(e.message));
    const timer = setInterval(
      () => refresh().catch((e) => setError(e.message)),
      10000,
    );
    return () => clearInterval(timer);
  }, [refresh]);
  const current = modules.find((m) => m[0] === section) || modules[0];
  async function logout() {
    try {
      await api("/junbujian/auth/logout", { method: "POST" });
      location.href = "/junbujian/login";
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <div className="admin-shell">
      <aside className="admin-sidebar">
        <Link className="brand" href="/junbujian">
          <BrandSignature />
        </Link>
        <span className="admin-console-label">平台管理后台</span>
        <nav aria-label="后台管理导航">
          {modules.map(([key, label, Icon]) => (
            <Link
              key={key}
              href={key === "overview" ? "/junbujian" : "/junbujian/" + key}
              aria-current={section === key ? "page" : undefined}
              className={section === key ? "active" : ""}
            >
              <Icon size={18} />
              {label}
            </Link>
          ))}
        </nav>
        <div className="admin-account">
          <strong>{me?.name || "管理员"}</strong>
          <span>管理会话独立于创作前台</span>
          <Link href="/studio" target="_blank">
            打开创作前台 <ArrowUpRight size={15} />
          </Link>
          <button onClick={logout}>
            <LogOut size={15} />
            退出管理后台
          </button>
        </div>
      </aside>
      <main className="admin-main">
        <header className="admin-topbar">
          <span>
            观止云创TVC制作中心 <b>/</b> 管理后台
          </span>
          <span className="badge">仅管理员可访问</span>
        </header>
        <div className="admin-content">
          <div className="page-heading">
            <div>
              <span className="eyebrow">PLATFORM MANAGEMENT</span>
              <h1>{current[1]}</h1>
              <p>{current[3]}</p>
            </div>
            <button
              className="admin-refresh"
              onClick={() => refresh().catch((e) => setError(e.message))}
            >
              刷新数据
            </button>
          </div>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {section === "memberships" ? (
            <MembershipAdmin key="settings" mode="settings" />
          ) : section === "users" ? (
            <MembershipAdmin key="users" mode="users" />
          ) : section === "posters" ? (
            <PosterAdmin />
          ) : section === "tasks" ? (
            <TaskLogPanel />
          ) : (
            <AdminPanel
              key={section}
              section={section}
              role={me?.role}
              overview={overview}
              onChange={refresh}
            />
          )}
        </div>
      </main>
    </div>
  );
}
function TaskLogPanel() {
  const [data, setData] = useState<any>(null),
    [page, setPage] = useState(1),
    [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    async function load() {
      try {
        const d = await api("/junbujian/tasks?page=" + page);
        if (live) {
          setData(d);
          setError("");
        }
      } catch (e) {
        if (live) setError((e as Error).message);
      }
    }
    load();
    const t = setInterval(load, 10000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [page]);
  const labels: Record<string, string> = {
    accepted: "已受理",
    submitting: "正在提交",
    submission_unknown: "提交待核对",
    queued: "排队中",
    running: "生成中",
    saving: "保存中",
    save_failed: "保存失败",
    succeeded: "已完成",
    failed: "生成失败",
    cancelled: "已取消",
  };
  return (
    <section className="panel mg-panel">
      <h2>任务运行记录</h2>
      <p className="fine">
        每 10
        秒刷新。展示任务状态与安全错误信息，不展示密钥、签名下载地址或用户素材。
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {data ? (
        <>
          <div className="mg-table-wrap">
            <table className="mg-table">
              <thead>
                <tr>
                  <th>用户 / 任务</th>
                  <th>状态</th>
                  <th>运行信息</th>
                  <th>更新时间</th>
                  <th>最近事件</th>
                </tr>
              </thead>
              <tbody>
                {data.tasks.map((t: any) => (
                  <tr key={t.id}>
                    <td>
                      {t.name}
                      <small>{t.id}</small>
                      <small>
                        上游任务：{t.provider_task_id || "尚未受理"}
                      </small>
                    </td>
                    <td>{labels[t.state] || t.state}</td>
                    <td>
                      {t.last_error_code || "—"}
                      <small>{serviceMessage(t.message || "")}</small>
                    </td>
                    <td>{new Date(t.updated_at).toLocaleString("zh-CN")}</td>
                    <td>
                      <details>
                        <summary>查看事件</summary>
                        <ol>
                          {(t.events || []).map((e: any, i: number) => (
                            <li key={i}>
                              {labels[e.state] || e.state}
                              <small>
                                {new Date(e.created_at).toLocaleString("zh-CN")}
                              </small>
                            </li>
                          ))}
                        </ol>
                      </details>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!data.total && <p>暂无任务记录。</p>}
          <Pager page={page} total={data.total} limit={30} onPage={setPage} />
        </>
      ) : (
        !error && <p>正在读取任务记录…</p>
      )}
    </section>
  );
}
