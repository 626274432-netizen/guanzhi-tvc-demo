import type { User } from "../auth";
import { isDemo } from "../demo";
import { requireAdmin } from "../admin";
import { boundedBody } from "../http";
import { AppError, fail } from "../errors";
import { pool } from "../db";
import { readPrivateFile } from "../storage";
import {
  POSTER_CAPABILITIES,
  posterEstimate,
  createPoster,
  listPosters,
  posterImage,
  mutatePoster,
  releaseUnknownPoster,
} from "./index";
const headers = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};
export async function posterRoutes(
  req: Request,
  user: User,
  route: string,
): Promise<Response | undefined> {
  const admin = route.startsWith("admin/"),
    p = route.replace(/^admin\//, "").split("/");
  if (p[0] !== "posters") return;
  const json = (d: unknown, status = 200) =>
    Response.json(d, { status, headers });
  const body = async () => {
    try {
      return JSON.parse((await boundedBody(req, 140000)).toString());
    } catch (e) {
      if (e instanceof AppError) throw e;
      fail(400, "INVALID_JSON", "请求格式错误。");
    }
  };
  if (
    !admin &&
    p.length === 2 &&
    p[1] === "capabilities" &&
    req.method === "GET"
  )
    return json({ ...POSTER_CAPABILITIES, isDemo: isDemo() });
  if (!admin && p.length === 2 && p[1] === "estimate" && req.method === "POST")
    return json(await posterEstimate(user, await body()));
  if (p.length === 2 && p[1] === "jobs") {
    if (req.method === "GET")
      return json(await listPosters(user, new URL(req.url), admin));
    if (!admin && req.method === "POST")
      return json(
        await createPoster(
          user,
          await body(),
          req.headers.get("idempotency-key"),
        ),
        202,
      );
  }
  if (p.length === 3 && p[1] === "images" && req.method === "GET") {
    const i = await posterImage(user, p[2], admin),
      b = await readPrivateFile(i.output_key);
    const attachment = new URL(req.url).searchParams.get("attachment") === "1";
    if (attachment)
      await pool().query(
        "INSERT INTO poster_events(task_id,state,details) VALUES($1,'download',$2)",
        [i.task_id, { actorId: user.id, sha256: i.sha256, visibleMark: true }],
      );
    return new Response(new Uint8Array(b), {
      headers: {
        ...headers,
        "Content-Type": "image/png",
        "Content-Length": String(b.length),
        "Content-Disposition": `${attachment ? "attachment" : "inline"}; filename="guanzhi-poster-${i.id}.png"`,
      },
    });
  }
  if (
    admin &&
    p.length === 4 &&
    p[1] === "jobs" &&
    p[3] === "events" &&
    req.method === "GET"
  ) {
    requireAdmin(user);
    if (!/^[a-f\d-]{36}$/i.test(p[2])) fail(404, "NOT_FOUND", "任务不存在。");
    const { rows } = await pool().query(
      "SELECT state,details,created_at FROM poster_events WHERE task_id=$1 ORDER BY id DESC LIMIT 100",
      [p[2]],
    );
    return json({ events: rows });
  }
  if (p.length === 4 && p[1] === "jobs" && req.method === "POST") {
    const b = await body();
    if (admin && p[3] === "release")
      return json(
        await releaseUnknownPoster(
          user,
          p[2],
          typeof b.reason === "string" ? b.reason : "",
        ),
      );
    if (!admin) return json(await mutatePoster(user, p[2], p[3], b.starred));
  }
  fail(404, "NOT_FOUND", "海报接口不存在。");
}
