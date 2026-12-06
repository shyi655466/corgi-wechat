import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { networkInterfaces } from "node:os";

const config = new URL("../miniprogram/utils/voice-lan.local.js", import.meta.url);
const require = createRequire(config);
const privateAddress = /^(?:10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)/;

export function prepareLan() {
  const route = execFileSync("/sbin/route", ["-n", "get", "default"], { encoding: "utf8" });
  const adapter = route.match(/interface:\s*(\S+)/)?.[1];
  const host = networkInterfaces()[adapter]?.find(info => info.family === "IPv4" && privateAddress.test(info.address))?.address;
  if (!host) throw new Error("请先将 Mac 连接手机热点或同一 Wi-Fi，再启动语音服务。");

  const url = "http://" + host + ":8791";
  const current = existsSync(config) ? require("./voice-lan.local.js") : {};
  if (current.url === url && /^[a-f0-9]{48}$/.test(current.token)) return { host, ...current };

  const lan = { url, token: randomBytes(24).toString("hex") };
  writeFileSync(config, "// Generated for local WeChat previews by the voice gateway.\nmodule.exports = "
    + JSON.stringify(lan, null, 2) + ";\n");
  return { host, ...lan };
}
