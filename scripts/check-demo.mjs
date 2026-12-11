import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
const origin = "http://127.0.0.1:3211",
  policyVersion = "2026-09-05.4";
const checks = [];
assert.equal(
  (await (await fetch(origin + "/api/v1/health")).json()).demo,
  true,
  "Only run checks against the isolated demo",
);
async function call(p, body, cookie = "", method = body ? "POST" : "GET") {
  const r = await fetch(origin + "/api/v1/" + p, {
    method,
    headers: {
      Origin: origin,
      ...(cookie ? { cookie } : {}),
      ...(body instanceof FormData
        ? {}
        : { "Content-Type": "application/json" }),
      "Idempotency-Key": randomUUID(),
    },
    body: body
      ? body instanceof FormData
        ? body
        : JSON.stringify(body)
      : undefined,
  });
  const d = await r.json();
  assert.ok(r.ok, p + " " + r.status + " " + JSON.stringify(d));
  return { d, cookie: r.headers.get("set-cookie")?.split(";")[0] };
}
const login = async (admin = false) =>
  (
    await call(admin ? "junbujian/auth/login" : "auth/password/login", {
      username: admin ? "demo_admin" : "demo_creator",
      password: "Demo12345",
      consent: true,
      policyVersion,
    })
  ).cookie;
const user = await login(),
  admin = await login(true);
assert.match(user, /^demo_tvc_session=/);
assert.match(admin, /^demo_tvc_admin_session=/);
checks.push("用户/管理员登录与独立 cookie");
assert.equal(
  (
    await fetch(origin + "/api/v1/junbujian/users", {
      headers: { cookie: user },
    })
  ).status,
  401,
);
checks.push("用户会话不能访问后台");
const me = (await call("me", null, user)).d;
const profile = (await call("account", null, user)).d;
await call(
  "account/profile",
  { name: "演示创作者", revision: profile.revision },
  user,
);
checks.push("用户资料保存");
const up = async (filename, buf) => {
  const f = new FormData();
  f.set(
    "file",
    new Blob(
      [
        buf ||
          (await fs.readFile(
            ".local/demo-app/apps/web/public/demo-assets/" + filename,
          )),
      ],
      {
        type: filename.endsWith(".png")
          ? "image/png"
          : filename.endsWith(".mp4")
            ? "video/mp4"
            : "audio/wav",
      },
    ),
    filename,
  );
  f.set("rightsConfirmed", "true");
  return (await call("assets", f, user)).d;
};
const image = await up("reference.png"),
  video = await up("reference.mp4"),
  audio = await up("reference.wav");
assert.ok(image.id && video.id && audio.id);
checks.push("图片、视频、音频上传");
const input = {
  mode: "text",
  prompt: "为蓝色旅行杯制作产品广告，晨光桌面，突出包装质感。",
  duration: 15,
  ratio: "16:9",
  resolution: "768P",
  count: 1,
  assets: [],
  rightsConfirmed: true,
  policyVersion,
};
const optimized = (
  await call(
    "prompts/optimize",
    { input, direction: "简洁清新", lockedText: "观止云创" },
    user,
  )
).d;
assert.ok(optimized.prompt.includes("观止云创"));
checks.push("提示词优化、锁定文字保留");
const taskIds = [];
for (const item of [
  input,
  {
    ...input,
    duration: 4,
    mode: "frames",
    ratio: "adaptive",
    assets: [{ assetId: image.id, role: "first_frame" }],
  },
  {
    ...input,
    duration: 6,
    ratio: "9:16",
    mode: "reference",
    assets: [
      { assetId: image.id, role: "reference_image" },
      { assetId: video.id, role: "reference_video" },
      { assetId: audio.id, role: "reference_audio" },
    ],
  },
]) {
  const quote = (await call("quotes", item, user)).d;
  const created = (
    await call(
      "generations",
      { ...item, quoteId: quote.id || quote.quoteId },
      user,
    )
  ).d;
  taskIds.push(created.tasks[0].id);
  // preserve task concurrency rules: wait each until it is downloadable
  for (let i = 0; i < 60; i++) {
    const task = (await call("generations/" + taskIds.at(-1), null, user)).d;
    if (task.state === "succeeded") break;
    if (["failed", "save_failed"].includes(task.state))
      throw Error(JSON.stringify(task));
    await new Promise((r) => setTimeout(r, 1000));
  }
  const download = await fetch(
    origin + "/api/v1/generations/" + taskIds.at(-1) + "/download",
    { headers: { cookie: user } },
  );
  assert.equal(download.status, 200);
  await fs.mkdir(".local/demo-checks", { recursive: true });
  await fs.writeFile(
    ".local/demo-checks/" + item.mode + ".mp4",
    Buffer.from(await download.arrayBuffer()),
  );
}
checks.push("文生视频15秒、首尾帧、多参考视频生成和下载");
await call("generations/" + taskIds[0], { starred: true }, user, "PATCH");
await call("generations/" + taskIds[0], null, user, "DELETE");
await call("generations/" + taskIds[0] + "/restore", {}, user);
checks.push("视频星标、回收站与恢复");
const poster = {
  model: "gpt-image-2",
  prompt: "观止云创旅行杯海报，蓝色主题",
  size: "1024x1024",
  quality: "auto",
  assetIds: [],
  operation: "generate",
  rightsConfirmed: true,
  policyVersion: "poster-2026-09-29.1",
};
async function posterJob(input) {
  const created = (await call("posters/jobs", input, user)).d;
  let result;
  for (let i = 0; i < 40; i++) {
    const d = (await call("posters/jobs", null, user)).d;
    result = d.tasks.find((x) => x.id === created.id);
    if (result?.state === "succeeded") break;
    if (result?.state === "failed") throw Error(JSON.stringify(result));
    await new Promise((r) => setTimeout(r, 1000));
  }
  assert.equal(result?.state, "succeeded");
  return result;
}
const first = await posterJob(poster);
const pic = first.images[0];
assert.ok(pic.id);
const png = await fetch(origin + pic.url, { headers: { cookie: user } });
assert.equal(png.status, 200);
const pngBytes = Buffer.from(await png.arrayBuffer());
assert.equal((await sharp(pngBytes).metadata()).width, 1024);
await fs.writeFile(".local/demo-checks/poster.png", pngBytes);
for (const operation of ["edit", "variation", "expand"])
  await posterJob({
    ...poster,
    operation,
    sourceImageId: pic.id,
    assetIds: [image.id],
    size: operation === "expand" ? "1536x1024" : "1024x1024",
  });
// Mask must contain fully transparent and opaque areas.
const maskBytes = await sharp({
  create: {
    width: 1024,
    height: 1024,
    channels: 4,
    background: { r: 255, g: 255, b: 255, alpha: 0 },
  },
})
  .composite([
    {
      input: await sharp({
        create: {
          width: 512,
          height: 1024,
          channels: 4,
          background: { r: 255, g: 255, b: 255, alpha: 1 },
        },
      })
        .png()
        .toBuffer(),
      left: 0,
      top: 0,
    },
  ])
  .png()
  .toBuffer();
const uploadedMask = await up("mask.png", maskBytes);
await posterJob({
  ...poster,
  operation: "mask",
  sourceImageId: pic.id,
  maskId: uploadedMask.id,
});
checks.push("海报生成、参考图编辑、变体、扩图、蒙版局部修改与下载");
for (const action of ["star", "trash", "restore"])
  await call(
    "posters/jobs/" + first.id + "/" + action,
    action === "star" ? { starred: true } : {},
    user,
  );
checks.push("海报星标、回收站与恢复");
const wm = (await call("settings/watermark", null, user)).d;
await call(
  "settings/watermark",
  { removeVisible: true, accepted: true, policyVersion: wm.policyVersion },
  user,
);
await call(
  "settings/watermark",
  { removeVisible: false, accepted: false, policyVersion: wm.policyVersion },
  user,
);
checks.push("水印协议设置与保存");
await call(
  "reports",
  { kind: "feedback", message: "演示版验收反馈：创作流程可以正常操作。" },
  user,
);
checks.push("用户反馈提交");
const plans = (await call("junbujian/memberships", null, admin)).d;
await call(
  "junbujian/memberships",
  {
    action: "giftVideo",
    userId: me.id,
    count: 5,
    reason: "演示管理员发放次数",
  },
  admin,
);
await call(
  "junbujian/memberships",
  {
    action: "grant",
    userId: me.id,
    planId: plans.plans.find((x) => x.active).id,
    reason: "演示套餐开通，无实际收款",
  },
  admin,
);
for (const endpoint of [
  "junbujian/users",
  "junbujian/tasks",
  "junbujian/usage",
  "junbujian/audit",
  "junbujian/watermark-events",
  "junbujian/posters/jobs",
  "memberships",
  "billing/usage",
])
  await call(endpoint, null, endpoint.startsWith("junbujian") ? admin : user);
checks.push("管理员分配次数、开通套餐及用户/用量/任务/审计/水印日志");
const email = "demo" + Date.now() + "@example.com",
  username = "tester" + Date.now();
const register = {
  email,
  purpose: "register",
  consent: true,
  policyVersion,
  emailPolicyVersion: "email-2026-10-01",
};
const challenge = (await call("auth/email/send", register)).d;
const inbox = (await call("demo/mail")).d.messages;
const code = inbox.find((x) => x.to === email).code;
const registration = await call("auth/email/verify", {
  ...register,
  challengeId: challenge.challengeId,
  code,
  username,
  password: "Demo12345",
  passwordConfirm: "Demo12345",
});
const newbie = (await call("me", null, registration.cookie)).d;
assert.equal(newbie.username, username);
checks.push("邮箱注册、演示验证码、登录和注册赠送");
const report = {
  at: new Date().toISOString(),
  origin,
  checks,
  videoTaskIds: taskIds,
  posterTaskId: first.id,
  registeredUserId: newbie.id,
  registeredEmail: email,
};
await fs.writeFile(
  ".local/demo-checks/report.json",
  JSON.stringify(report, null, 2),
);
console.log(JSON.stringify(report, null, 2));
