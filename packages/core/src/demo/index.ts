import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { root, assertRuntime } from "../config";
export const isDemo = () => process.env.TVC_DEMO === "1";
export async function demoMail(to: string, code: string, purpose: string) {
  assertRuntime();
  const file = path.join(root, ".local/demo-mail.json");
  const old = await readDemoMail();
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(
    file,
    JSON.stringify(
      [{ to, code, purpose, at: new Date().toISOString() }, ...old].slice(
        0,
        30,
      ),
    ),
    { mode: 0o600 },
  );
}
export async function readDemoMail() {
  if (!isDemo()) throw Error("DEMO_ONLY");
  assertRuntime();
  return JSON.parse(
    await fs
      .readFile(path.join(root, ".local/demo-mail.json"), "utf8")
      .catch(() => "[]"),
  );
}
const xml = (v: string) =>
  v.replace(
    /[<>&"']/g,
    (c) =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        '"': "&quot;",
        "'": "&apos;",
      })[c]!,
  );
export async function demoImage(
  input: { size: string; prompt: string; operation?: string },
  images: Buffer[],
) {
  assertRuntime();
  const [w, h] = input.size.split("x").map(Number);
  const font = Math.max(14, Math.floor(w / 35));
  const lines =
    Array.from(input.prompt)
      .slice(0, 140)
      .join("")
      .match(/.{1,20}/gu) || [];
  const svg = `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#07325b"/><stop offset="1" stop-color="#148fce"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${w * 0.8}" cy="${h * 0.25}" r="${w * 0.45}" fill="#9ae9ff" opacity=".16"/><text x="${w * 0.07}" y="${h * 0.14}" font-family="sans-serif" font-size="${font}" fill="#a4deff">GUANZHI · CREATIVE STUDIO</text>${lines.map((s, i) => `<text x="${w * 0.07}" y="${h * 0.28 + i * font * 1.6}" font-family="sans-serif" font-size="${font}" fill="white">${xml(s)}</text>`).join("")}<text x="${w * 0.07}" y="${h * 0.91}" font-family="sans-serif" font-size="${font}" fill="white">DEMO SAMPLE · ${xml(input.operation || "generate")}</text><text x="${w * 0.07}" y="${h * 0.96}" font-family="sans-serif" font-size="${font * 0.7}" fill="white">本机流程演示 · 非 AI 生成 · 不产生费用</text></svg>`;
  let image = sharp(Buffer.from(svg));
  if (images[0]) {
    const thumb = await sharp(images[0])
      .resize({
        width: Math.round(w * 0.4),
        height: Math.round(h * 0.27),
        fit: "inside",
      })
      .png()
      .toBuffer();
    image = image.composite([
      { input: thumb, top: Math.round(h * 0.59), left: Math.round(w * 0.53) },
    ]);
  }
  return {
    requestId: "demo-" + randomUUID(),
    data: {
      data: [{ b64_json: (await image.png().toBuffer()).toString("base64") }],
    },
  };
}
export function demoText(messages: unknown[]) {
  assertRuntime();
  const raw = messages as { role: string; content: string }[];
  const p = JSON.parse(raw.find((x) => x.role === "user")!.content);
  const a = Math.max(1, Math.floor(p.duration / 3)),
    b = Math.max(a + 1, Math.floor((p.duration * 2) / 3));
  const result = {
    goal: "【演示模板】" + String(p.original).slice(0, 85),
    visual:
      "围绕用户描述的主体组织画面，保持产品形状、包装与颜色一致。" +
      String(p.direction || "").slice(0, 180),
    references: (p.references || []).map((r: any) => ({
      label: r.label,
      purpose: "保持参考主体与视觉风格一致",
    })),
    shots: [
      {
        start: 0,
        end: a,
        description:
          "以环境全景建立场景，主体自然进入画面，柔和侧光，缓慢推近。",
      },
      {
        start: a,
        end: b,
        description:
          "切换中近景呈现产品细节，稳定运镜，背景简洁，突出主体质感。",
      },
      {
        start: b,
        end: p.duration,
        description:
          "回到产品主视觉，缓慢停止运镜，留出品牌文字区域并定格收尾。",
      },
    ],
    sound: "轻柔节奏音乐配合自然环境音。",
    constraints: "不虚构品牌功效与认证，不改变参考产品包装。",
    changes: ["演示：将输入整理为开场、细节、收尾三段镜头时间线。"],
    warnings: [
      "这是本机固定模板演示，未调用 AI 模型，正式创意质量请在真实版验证。",
    ],
  };
  // Locked copy is preserved in shot descriptions without exceeding schema lengths.
  const locked = (p.lockedText || []).join("\n");
  if (locked) {
    const chunks = locked.match(/.{1,170}/gs) || [];
    chunks.slice(0, 3).forEach((s: string, i: number) => {
      result.shots[i].description += "\n保留文字：" + s;
    });
  }
  const data = {
    choices: [
      { finish_reason: "stop", message: { content: JSON.stringify(result) } },
    ],
    usage: { prompt_tokens: 0, completion_tokens: 0 },
  };
  return { response: new Response(JSON.stringify(data)), data };
}
