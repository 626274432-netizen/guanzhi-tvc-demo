import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import sharp from "sharp";
import { root } from "../packages/core/src/config";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { pool, transaction } from "../packages/core/src/db";
import { assertRuntime } from "../packages/core/src/config";
import { hashPassword } from "../packages/core/src/auth/admin-password";
assertRuntime();
if (process.env.TVC_DEMO !== "1") throw Error("DEMO_ONLY");
try {
  await transaction(async (db) => {
    const owner = (
      await db.query("SELECT id FROM users WHERE is_owner FOR UPDATE")
    ).rows[0];
    const digest = await hashPassword("Demo12345");
    await db.query("UPDATE users SET name='演示管理员' WHERE id=$1", [
      owner.id,
    ]);
    await db.query(
      "INSERT INTO admin_credentials(user_id,username,password_hash) VALUES($1,'demo_admin',$2) ON CONFLICT DO NOTHING",
      [owner.id, digest],
    );
    let user = (
      await db.query("SELECT id FROM users WHERE username='demo_creator'")
    ).rows[0];
    if (!user) {
      user = { id: randomUUID() };
      await db.query(
        "INSERT INTO users(id,name,role,username,email,email_verified_at,password_hash,invite_hash,real_generation_enabled) VALUES($1,'演示创作者','user','demo_creator','creator@demo.test',now(),$2,$3,true)",
        [
          user.id,
          digest,
          createHash("sha256").update(randomBytes(32)).digest("hex"),
        ],
      );
    }
    for (const id of [owner.id, user.id]) {
      if (
        !(
          await db.query("SELECT 1 FROM entitlement_grants WHERE owner_id=$1", [
            id,
          ])
        ).rowCount
      )
        await db.query(
          "INSERT INTO entitlement_grants(id,owner_id,kind,snapshot,title,video_total,image_total) VALUES($1,$2,'signup',$3,'本机演示额度（无现金价值）',100,100)",
          [randomUUID(), id, { demo: true }],
        );
    }
  });
  const assets = path.join(root, "apps/web/public/demo-assets");
  await fs.mkdir(assets, { recursive: true });
  await sharp({
    create: { width: 1024, height: 1024, channels: 3, background: "#bce7ff" },
  })
    .composite([
      {
        input: Buffer.from(
          '<svg width="1024" height="1024"><rect x="362" y="220" width="300" height="550" rx="65" fill="#007bca"/><rect x="345" y="195" width="334" height="75" rx="30" fill="#12395e"/><text x="512" y="525" text-anchor="middle" fill="white" font-size="50">DEMO</text><text x="512" y="900" text-anchor="middle" fill="#12395e" font-size="32">REFERENCE SAMPLE</text></svg>',
        ),
      },
    ])
    .png()
    .toFile(path.join(assets, "reference.png"));
  await fs.copyFile(
    path.join(root, "tests/fixtures/mock-video.mp4"),
    path.join(assets, "reference.mp4"),
  );
  execFileSync(
    process.env.FFMPEG_PATH || "ffmpeg",
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=3",
      path.join(assets, "reference.wav"),
    ],
    { stdio: "ignore" },
  );
  console.log("独立演示账号和额度已准备；重启保留现有演示记录。");
} finally {
  await pool().end();
}
