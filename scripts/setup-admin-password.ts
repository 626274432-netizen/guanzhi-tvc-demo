import fs from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { pool, transaction } from "../packages/core/src/db";
import { hashPassword } from "../packages/core/src/auth/admin-password";
import { root } from "../packages/core/src/config";
const file = path.join(root, ".local/超级管理员登录资料.md");
try {
  await transaction(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(7142316)");
    const {
      rows: [owner],
    } = await db.query(
      "SELECT id FROM users WHERE is_owner AND role='admin' AND status='active' FOR UPDATE",
    );
    if (!owner)
      throw Error("未找到有效的平台所有者，请先检查数据库初始化状态。");
    const old = await db.query(
      "SELECT 1 FROM admin_credentials WHERE user_id=$1",
      [owner.id],
    );
    if (old.rowCount) {
      console.log("超级管理员已设置，本次未更改密码。");
      return;
    }
    const username = "guanzhi_admin";
    const password = randomBytes(24).toString("base64url");
    const digest = await hashPassword(password);
    const doc = `# 观止云创TVC制作中心｜超级管理员登录资料（私有）\n\n设置日期：2026-10-01（北京时间）\n\n- 后台登录网址：http://127.0.0.1:3210/junbujian/login\n- 超级管理员账号：\`${username}\`\n- 登录密码：\`${password}\`\n- 后台首页：http://127.0.0.1:3210/junbujian\n- 用户及套餐管理：http://127.0.0.1:3210/junbujian/users\n- 用户注册／账号登录：http://127.0.0.1:3210/login\n\n## 如何使用\n\n1. 打开后台登录网址，填写上面的账号和密码。\n2. 阅读并同意使用与隐私说明，然后登录。\n3. 用户自行邮箱注册，管理员在“用户管理”中开通或调整套餐。\n\n后台不再使用访问码。用户前台默认显示邮箱注册，已有账号点击“账号登录”。前后台会话相互独立；超级管理员在前台点击“账号登录”，可使用与后台相同的账号和密码；无需重复注册。\n\n这是沿用原所有者身份配置的账号，已有用户、作品和管理日志保留。旧访问码登录已停用。未绑定邮箱的历史账号没有自动迁移到新注册账号，其历史作品保留。\n\n当前地址仅在本机使用。部署公网后需替换为正式 HTTPS 域名。此文档包含密码，请勿分享、提交 Git 或上传公开网盘。数据库只保存加盐密码摘要；本文件为私有登录资料，文件权限为 600。\n\n遗失密码时，请要求开发助手通过本机管理流程重新设置并注销旧会话；重复运行初始化脚本不会重置已设置的密码。\n`;
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await fs.writeFile(file, doc, { flag: "wx", mode: 0o600 });
    await db.query(
      "INSERT INTO admin_credentials(user_id,username,password_hash) VALUES($1,$2,$3)",
      [owner.id, username, digest],
    );
    await db.query("DELETE FROM sessions WHERE user_id=$1 AND scope='admin'", [
      owner.id,
    ]);
    console.log("超级管理员已设置；账号与密码已写入本机私有文档，未输出密码。");
  });
} finally {
  await pool().end();
}
