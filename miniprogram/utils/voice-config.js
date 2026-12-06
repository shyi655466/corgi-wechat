let lan;
try {
  lan = require("./voice-lan.local.js");
} catch {
  // The gateway generates this file when it starts in LAN mode.
}

// Use an approved HTTPS request domain for a release.
const phoneGateway = "";

function voiceGateway() {
  const { platform } = wx.getDeviceInfo ? wx.getDeviceInfo() : wx.getSystemInfoSync();
  const envVersion = wx.getAccountInfoSync?.().miniProgram?.envVersion;
  if (phoneGateway) return { url: phoneGateway.replace(/\/+$/, "") };
  if ((platform === "devtools" || envVersion === "develop") && lan?.url) return lan;
  return { url: platform === "devtools" ? "http://127.0.0.1:8791" : "" };
}

module.exports = { voiceGateway };
