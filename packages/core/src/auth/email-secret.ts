import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { root } from "../config";
export function emailSecret() {
  const file = path.join(root, ".local/email-auth.key");
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  try {
    fs.writeFileSync(file, randomBytes(32).toString("hex"), {
      flag: "wx",
      mode: 0o600,
    });
  } catch (e: any) {
    if (e.code !== "EEXIST") throw e;
  }
  return fs.readFileSync(file, "utf8").trim();
}
