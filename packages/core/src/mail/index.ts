import { isDemo, demoMail } from "../demo";
import fs from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import nodemailer from "nodemailer";
import { root } from "../config";

export function mailConfig() {
  const file = path.join(root, ".local/邮箱注册配置.env");
  const local = fs.existsSync(file)
    ? parseEnv(fs.readFileSync(file, "utf8"))
    : {};
  const get = (key: string) => (process.env[key] ?? local[key] ?? "").trim();
  return {
    user: get("SMTP_USER"),
    pass: get("SMTP_PASS"),
    testTo: get("MAIL_TEST_TO"),
  };
}
export function mailReady() {
  if (isDemo()) return true;
  const c = mailConfig();
  return /^[^\s@]+@qq\.com$/i.test(c.user) && /^[a-zA-Z0-9]{16}$/.test(c.pass);
}
export function mailTransport() {
  const c = mailConfig();
  if (!mailReady())
    throw new Error("QQ 邮箱配置不完整，请管理员检查私有配置。");
  return nodemailer.createTransport({
    host: "smtp.qq.com",
    port: 465,
    secure: true,
    auth: { user: c.user, pass: c.pass },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
    logger: false,
    debug: false,
  });
}
export async function sendCode(to: string, code: string, purpose: string) {
  if (isDemo()) return demoMail(to, code, purpose);
  const transport = mailTransport();
  try {
    const info = await transport.sendMail({
      from: { name: "观止云创TVC制作中心", address: mailConfig().user },
      to,
      subject: `观止云创 · ${purpose === "register" ? "注册" : "找回密码"}验证码`,
      text: `你的验证码是：${code}\n\n10 分钟内有效，仅可使用一次。请在观止云创TVC制作中心页面输入。\n请勿向他人透露验证码。若不是你本人操作，请忽略本邮件。`,
    });
    if (!info.accepted?.length) throw new Error("邮件未被服务器接收");
  } finally {
    transport.close();
  }
}
