let lan;
try {
  lan = require("./voice-lan.local.js");
} catch {
  // The gateway generates this file when it starts in LAN mode.
}

// Use an approved HTTPS request domain for a release.
const phoneGateway = "";

function environment() {
  const { platform } = wx.getDeviceInfo ? wx.getDeviceInfo() : wx.getSystemInfoSync();
  const envVersion = wx.getAccountInfoSync?.().miniProgram?.envVersion;
  return { platform, envVersion };
}

function voiceGateway() {
  const { platform, envVersion } = environment();
  if (phoneGateway) return { url: phoneGateway.replace(/\/+$/, "") };
  if ((platform === "devtools" || envVersion === "develop") && lan?.url) return lan;
  return { url: platform === "devtools" ? "http://127.0.0.1:8791" : "" };
}

// Technical error details are only shown to developers (devtools / develop builds).
function isDevBuild() {
  const { platform, envVersion } = environment();
  return platform === "devtools" || envVersion === "develop";
}

module.exports = { voiceGateway, isDevBuild };
