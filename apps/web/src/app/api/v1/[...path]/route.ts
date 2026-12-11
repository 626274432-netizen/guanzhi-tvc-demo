import { isDemo, readDemoMail } from "@core/demo";
import {
  accountProfile,
  accountAvatar,
  saveProfile,
  changeOwnPassword,
} from "@core/auth/profile";
import { mutateAccount, accountRecords } from "@core/admin/accounts";
import {
  offerCatalog,
  offerQr,
  saveOfferDisplay,
} from "@core/memberships/offers";
import { loginUser } from "@core/auth/user-password";
import { loginAdmin } from "@core/auth/admin-password";
import { emailStatus, requestEmailCode, verifyEmail } from "@core/auth/email";
import {
  entitlementSummary,
  membershipAdmin,
  mutateMembership,
} from "@core/memberships";
import { relayKey } from "@core/providers/guanzhi-relay";
import { posterRoutes } from "@core/posters/routes";
import { VIDEO_PROMPT_BODY_MAX_BYTES } from "../../../../../../../packages/contracts/src/prompt";
import { taskLogs } from "@core/admin/task-logs";
import {
  getWatermarkSettings,
  saveWatermarkSettings,
  listWatermarkEvents,
  shouldRemoveVisible,
  logWatermark,
} from "@core/watermark";
import { requireImplicitMark } from "@core/watermark/verify-output";
import { optimizePrompt, promptUsage } from "@core/prompt";
import { estimatePoints, toPoints } from "@core/points";
import fs from "node:fs/promises";
import path from "node:path";
import { root, videoProvider } from "@core/config";
import { mutateAdmin, listUsers, auditLog, requireAdmin } from "@core/admin";
import { countUsage } from "@core/memberships";
import { randomUUID } from "node:crypto";
import { boundedBody, mediaResponse } from "@core/http";
import { AppError, fail } from "@core/errors";
import { currentUser, checkOrigin, logout, sessionHeader } from "@core/auth";
import {
  createGeneration,
  parseInput,
  quote,
  listTasks,
  getTask,
  mutateTask,
  toView,
  retrySave,
} from "@core/generation";
import { getAsset, readPrivateFile, uploadAsset } from "@core/storage";
import { pool } from "@core/db";
import { assertRuntime, POLICY_VERSION } from "@core/config";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
};
function json(data: unknown, status = 200, extra: Record<string, string> = {}) {
  return Response.json(data, { status, headers: { ...headers, ...extra } });
}
async function body(req: Request, limit = 16000) {
  try {
    return JSON.parse((await boundedBody(req, limit)).toString("utf8"));
  } catch (e) {
    if (e instanceof AppError) throw e;
    fail(400, "INVALID_JSON", "请求格式不正确。");
  }
}
async function handle(
  req: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const requestId = randomUUID();
  try {
    assertRuntime();
    const parts = [...(await params).path];
    // Only the new external route is exposed; internal admin authorization remains unchanged.
    if (parts[0] === "admin") fail(404, "NOT_FOUND", "接口不存在。");
    if (parts[0] === "junbujian") parts[0] = "admin";
    const route = parts.join("/"),
      method = req.method;
    if (method !== "GET") checkOrigin(req);
    if (route === "demo/mail" && method === "GET" && isDemo())
      return json({ messages: await readDemoMail() });
    if (route === "health" && method === "GET") {
      await pool().query("SELECT 1");
      return json({ ok: true, mode: videoProvider(), demo: isDemo() });
    }
    if (route === "auth/email/status" && method === "GET")
      return json(await emailStatus());
    if (route === "offers" && method === "GET")
      return json(await offerCatalog());
    if (route === "offers/qr" && method === "GET") {
      const qr = await offerQr();
      return new Response(new Uint8Array(qr.qr_image), {
        headers: { ...headers, "Content-Type": qr.qr_mime },
      });
    }
    if (route === "auth/email/send" && method === "POST")
      return json(await requestEmailCode(await body(req)));
    if (route === "auth/email/verify" && method === "POST") {
      const token = await verifyEmail(await body(req));
      if (typeof token !== "string")
        return json({ ok: true, reset: true, username: token.username }, 200, {
          "Set-Cookie": sessionHeader("front"),
        });
      return json({ ok: true }, 200, {
        "Set-Cookie": sessionHeader("front", token),
      });
    }
    if (route === "auth/password/login" && method === "POST") {
      const token = await loginUser(await body(req));
      return json({ ok: true }, 200, {
        "Set-Cookie": sessionHeader("front", token),
      });
    }
    if (route === "auth/login" && method === "POST")
      fail(
        410,
        "INVITE_LOGIN_REMOVED",
        "访问码登录已停用，请使用邮箱注册或登录。",
      );
    if (route === "admin/auth/login" && method === "POST") {
      const token = await loginAdmin(await body(req));
      return json({ ok: true }, 200, {
        "Set-Cookie": sessionHeader("admin", token),
      });
    }
    if (
      ["auth/logout", "admin/auth/logout"].includes(route) &&
      method === "POST"
    ) {
      const scope = route.startsWith("admin/") ? "admin" : "front";
      await logout(req, scope);
      return json({ ok: true }, 200, {
        "Set-Cookie": sessionHeader(scope),
      });
    }
    const user = await currentUser(
      req,
      parts[0] === "admin" ? "admin" : "front",
    );
    if (route.startsWith("posters/") || route.startsWith("admin/posters/")) {
      const result = await posterRoutes(req, user, route);
      if (result) return result;
    }
    if (route === "account" && method === "GET")
      return json(await accountProfile(user));
    if (route === "account/profile" && method === "POST")
      return json(await saveProfile(user, await body(req, 2900000), req));
    if (route === "account/password" && method === "POST") {
      const result = await changeOwnPassword(user, await body(req), req);
      return json(result, 200, { "Set-Cookie": sessionHeader("front") });
    }
    if (route === "account/avatar" && method === "GET") {
      const avatar = await accountAvatar(user);
      if (!avatar) fail(404, "NOT_FOUND", "尚未设置头像。");
      return new Response(new Uint8Array(avatar), {
        headers: { ...headers, "Content-Type": "image/png" },
      });
    }
    if (route === "admin/me" && method === "GET") return json(user);
    if (route === "admin/tasks" && method === "GET")
      return json(await taskLogs(user, new URL(req.url)));
    if (route === "settings/watermark" && method === "GET")
      return json(await getWatermarkSettings(user));
    if (route === "settings/watermark" && method === "POST")
      return json(await saveWatermarkSettings(user, await body(req)));
    if (route === "admin/watermark-events" && method === "GET")
      return json(
        await listWatermarkEvents(
          user,
          new URL(req.url).searchParams.get("page"),
        ),
      );
    if (route === "prompts/optimize" && method === "POST")
      return json(
        await optimizePrompt(
          user,
          await body(req, VIDEO_PROMPT_BODY_MAX_BYTES),
          req.headers.get("idempotency-key"),
        ),
      );
    if (route === "me" && method === "GET")
      return json({
        ...user,
        ...(await accountProfile(user)),
        entitlements: await entitlementSummary(user.id),
      });
    if (route === "memberships" && method === "GET")
      return json(await entitlementSummary(user.id));
    if (route === "billing/usage" && method === "GET")
      return json(await countUsage(user, new URL(req.url)));
    if (parts[0] === "admin") {
      requireAdmin(user);
      if (route === "admin/offers" && method === "GET")
        return json(await offerCatalog());
      if (route === "admin/offers" && method === "POST")
        return json(
          await saveOfferDisplay(
            user,
            await body(req, 2900000),
            req.headers.get("idempotency-key"),
          ),
        );
      if (route === "admin/memberships" && method === "GET")
        return json({
          ...(await membershipAdmin(
            user,
            new URL(req.url).searchParams.get("search") || "",
            Number(new URL(req.url).searchParams.get("page")) || 1,
            new URL(req.url).searchParams.get("userId") || "",
          )),
          mail: await emailStatus(),
        });
      if (route === "admin/memberships" && method === "POST")
        return json(
          await mutateMembership(
            user,
            await body(req),
            req.headers.get("idempotency-key"),
          ),
        );
      if (route === "admin/users" && method === "GET") {
        const d = await listUsers(user, new URL(req.url));
        return json({
          ...d,
          users: await Promise.all(
            d.users.map(async (u) => ({
              ...u,
              entitlements: await entitlementSummary(u.id),
            })),
          ),
        });
      }
      if (
        (route === "admin/users" ||
          route === "admin/invitation-settings" ||
          (parts.length === 4 &&
            parts[1] === "users" &&
            parts[3] === "reset")) &&
        method === "POST"
      )
        fail(
          410,
          "INVITATIONS_REMOVED",
          "邀请账号与访问码已停用，用户请通过邮箱注册。",
        );
      if (
        parts.length === 4 &&
        parts[1] === "users" &&
        parts[3] === "account" &&
        method === "POST"
      )
        return json(
          await mutateAccount(
            user,
            parts[2],
            await body(req),
            req.headers.get("idempotency-key"),
          ),
        );
      if (
        parts.length === 4 &&
        parts[1] === "users" &&
        parts[3] === "records" &&
        method === "GET"
      )
        return json(await accountRecords(user, parts[2], new URL(req.url)));
      if (route === "admin/usage" && method === "GET")
        return json(await countUsage(user, new URL(req.url), true));
      if (route === "admin/audit" && method === "GET")
        return json(await auditLog(user, new URL(req.url)));
      if (
        parts.length === 4 &&
        parts[1] === "users" &&
        method === "POST" &&
        ["status", "generationAccess"].includes(parts[3])
      ) {
        return json(
          await mutateAdmin(
            user,
            parts[3] as "status" | "generationAccess",
            parts[2],
            await body(req),
            req.headers.get("idempotency-key"),
          ),
        );
      }
    }
    if (route === "capabilities" && method === "GET")
      return json({
        isDemo: isDemo(),
        isMock: videoProvider() === "mock",
        provider: videoProvider(),
        providerLabel: "云创算力",
        modes: ["text", "frames", "reference"],
        resolutions: ["768P", "2K"],
        durations: Array.from({ length: 12 }, (_, i) => i + 4),
        maxBatchCount: 1,
        canCancel: true,
        policyVersion: POLICY_VERSION,
        realProviderEnabled: videoProvider() !== "mock",
        ownerOnly: false,
        estimatedRatesFen:
          videoProvider() === "guanzhi-meta" ? null : { "768P": 50, "2K": 80 },
      });
    if (route === "estimates" && method === "POST") {
      const b = await body(req);
      const input = parseInput({
        ...b,
        prompt: "仅用于生成参数检查",
        rightsConfirmed: true,
        policyVersion: POLICY_VERSION,
      });
      const snapshot = await estimatePoints(user.id, input, pool(), true);
      return json({
        points:
          snapshot.billingMode === "counts" ? 1 : toPoints(snapshot.totalUnits),
        billingUnit: snapshot.billingMode === "counts" ? "counts" : "points",
        snapshot,
        watermarkRemoved:
          videoProvider() !== "mock" &&
          (await getWatermarkSettings(user)).removeVisible,
      });
    }
    if (route === "quotes" && method === "POST")
      return json(
        await quote(
          user,
          parseInput(await body(req, VIDEO_PROMPT_BODY_MAX_BYTES)),
        ),
      );
    if (route === "generations" && method === "POST") {
      const b = await body(req, VIDEO_PROMPT_BODY_MAX_BYTES);
      const { quoteId, ...rest } = b;
      return json(
        await createGeneration(
          user,
          parseInput(rest),
          quoteId,
          req.headers.get("idempotency-key"),
        ),
        202,
      );
    }
    if (route === "generations" && method === "GET")
      return json({
        tasks: await listTasks(
          user,
          new URL(req.url).searchParams.get("scope") === "trash",
        ),
      });
    if (parts[0] === "generations" && parts[1]) {
      const t = await getTask(user, parts[1]);
      if (parts[2] === "download" && method === "GET") {
        if (t.deleted_at || !t.output_key || t.state !== "succeeded")
          fail(404, "FILE_NOT_READY", "作品尚未完成或已移入回收站。");
        if (shouldRemoveVisible(t.watermark_snapshot)) {
          try {
            await requireImplicitMark(t.output_key);
          } catch {
            fail(
              409,
              "IMPLICIT_MARK_MISSING",
              "无法核验文件的 AI 隐式标识，已暂停提供该成片，请联系管理员。",
            );
          }
        }
        const bytes = await readPrivateFile(t.output_key);
        const attachment =
          new URL(req.url).searchParams.get("attachment") === "1";
        const response = mediaResponse(bytes, req.headers.get("range"), {
          ...headers,
          "Content-Type": "video/mp4",
          "Content-Disposition": `${attachment ? "attachment" : "inline"}; filename="${t.provider === "mock" ? "mock" : "minimax-h3"}-${t.id}.mp4"`,
        });
        if (
          shouldRemoveVisible(t.watermark_snapshot) &&
          [200, 206].includes(response.status)
        ) {
          await logWatermark(
            pool(),
            user,
            "file_served",
            {
              ...t.watermark_snapshot,
              providerTaskId: t.provider_task_id,
              sha256: t.output_sha256,
              httpStatus: response.status,
              attachment:
                new URL(req.url).searchParams.get("attachment") === "1",
            },
            t.id,
          );
        }
        return response;
      }
      if (parts[2] === "retry-save" && method === "POST")
        return json(await retrySave(user, t.id));
      if (parts[2] === "restore" && method === "POST")
        return json(await mutateTask(user, t.id, "restore"));
      if (parts[2] === "cancel" && method === "POST")
        return json(await mutateTask(user, t.id, "cancel"));
      if (parts.length === 2 && method === "GET") return json(toView(t));
      if (parts.length === 2 && method === "DELETE")
        return json(await mutateTask(user, t.id, "trash"));
      if (parts.length === 2 && method === "PATCH") {
        const b = await body(req);
        if (typeof b.starred !== "boolean")
          fail(400, "INVALID_INPUT", "星标值无效。");
        return json(await mutateTask(user, t.id, "star", b.starred));
      }
    }
    if (route === "assets" && method === "POST") {
      if (Number(req.headers.get("content-length") || 0) > 51 * 1024 * 1024)
        fail(413, "TOO_LARGE", "上传文件过大。");
      const content = await boundedBody(req, 51 * 1024 * 1024);
      const form = await new Request(req.url, {
        method: "POST",
        headers: req.headers,
        body: new Uint8Array(content),
      }).formData();
      const file = form.get("file");
      if (!(file instanceof File))
        fail(400, "INVALID_ASSET", "请选择素材文件。");
      return json(
        await uploadAsset(user, file, form.get("rightsConfirmed") as string),
        201,
      );
    }
    if (parts[0] === "assets" && parts.length === 2 && method === "GET") {
      const a = await getAsset(user, parts[1]);
      return mediaResponse(
        await readPrivateFile(a.storage_key),
        req.headers.get("range"),
        { ...headers, "Content-Type": a.mime },
      );
    }
    if (route === "reports" && method === "POST") {
      const b = await body(req);
      if (
        !["feedback", "deletion"].includes(b.kind) ||
        typeof b.message !== "string" ||
        b.message.trim().length < 5 ||
        b.message.length > 2000
      )
        fail(400, "INVALID_INPUT", "请填写 5–2000 字的说明。");
      const {
        rows: [n],
      } = await pool().query(
        "SELECT count(*)::int AS n FROM reports WHERE owner_id=$1 AND created_at>now()-interval '1 day'",
        [user.id],
      );
      if (n.n >= 10) fail(429, "RATE_LIMITED", "今日反馈次数已达测试上限。");
      await pool().query(
        "INSERT INTO reports(id,owner_id,kind,message) VALUES($1,$2,$3,$4)",
        [randomUUID(), user.id, b.kind, b.message.trim()],
      );
      return json({ ok: true }, 201);
    }
    if (route === "me/export" && method === "GET") {
      const { rows: assets } = await pool().query(
        "SELECT id,name,width,height,bytes,created_at FROM assets WHERE owner_id=$1",
        [user.id],
      );
      return json(
        {
          user,
          assets,
          // Preserve historical personal records after the advisor feature is retired.
          advisor: (
            await pool().query(
              "SELECT c.id AS chat_id,c.title,t.id AS turn_id,t.input,t.state,t.result,t.created_at FROM advisor_chats c LEFT JOIN advisor_turns t ON t.chat_id=c.id WHERE c.owner_id=$1 ORDER BY c.created_at,t.created_at",
              [user.id],
            )
          ).rows,
          activeTasks: await listTasks(user),
          trashedTasks: await listTasks(user, true),
          posters: (
            await pool().query(
              "SELECT id,model,request,state,reserved_units,settled_units,created_at,deleted_at FROM poster_tasks WHERE owner_id=$1 ORDER BY created_at",
              [user.id],
            )
          ).rows,
          exportedAt: new Date().toISOString(),
        },
        200,
        {
          "Content-Disposition":
            'attachment; filename="my-workspace-data.json"',
        },
      );
    }
    if (route === "admin/overview" && method === "GET") {
      if (user.role !== "admin")
        fail(403, "ADMIN_REQUIRED", "仅管理员可访问。");
      const {
        rows: [n],
      } = await pool().query(
        "SELECT count(*)::int AS count FROM generation_tasks",
      );
      const {
        rows: [h],
      } = await pool().query(
        "SELECT heartbeat_at>now()-interval '20 seconds' AS online FROM worker_health WHERE id='main'",
      );
      const { rows: reports } = await pool().query(
        "SELECT id,kind,message,status,created_at FROM reports ORDER BY created_at DESC LIMIT 100",
      );
      return json({
        provider: videoProvider(),
        isDemo: isDemo(),
        keyConfigured:
          videoProvider() === "guanzhi-meta"
            ? !!relayKey()
            : /^MINIMAX_API_KEY=.+$/m.test(
                await fs.readFile(path.join(root, ".env.local"), "utf8"),
              ),
        officialVerified:
          (
            await pool().query(
              "SELECT 1 FROM generation_tasks WHERE provider=$1 AND state='succeeded' LIMIT 1",
              [videoProvider()],
            )
          ).rowCount! > 0,
        promptUsage: await promptUsage(),
        taskCount: n.count,
        workerOnline: h?.online === true,
        reports,
      });
    }
    fail(404, "NOT_FOUND", "接口不存在。");
  } catch (e) {
    if (e instanceof AppError)
      return json(
        { error: { code: e.code, message: e.message }, requestId },
        e.status,
      );
    console.error("API failure", {
      requestId,
      type: e instanceof Error ? e.name : "unknown",
    });
    return json(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "服务暂时不可用，请稍后重试。",
        },
        requestId,
      },
      500,
    );
  }
}
export { handle as GET, handle as POST, handle as PATCH, handle as DELETE };
