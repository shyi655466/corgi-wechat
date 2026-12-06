const { voiceGateway } = require("./voice-config");

// Recording settings shared by the live stream and the whole-file fallback.
// MP3 at 32 kbps is about 4 KB/s, a tenth of raw 16 kHz PCM.
const RECORD_FORMAT = "mp3";
const RECORD_BITRATE = 32000;
const RECORD_FRAME_KB = 1; // about 250 ms of audio per onFrameRecorded callback

class GatewayError extends Error {
  constructor(message, { transport = false, status = 0 } = {}) {
    super(message);
    this.transport = transport;
    this.status = status;
  }
}

function decodeUtf8(buffer) {
  if (!buffer) return "";
  if (typeof buffer === "string") return buffer;
  const bytes = new Uint8Array(buffer);
  let escaped = "";
  for (let i = 0; i < bytes.length; i++) escaped += "%" + (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
  try {
    return decodeURIComponent(escaped);
  } catch {
    return "";
  }
}

function readHeader(headers, name) {
  if (!headers) return "";
  const wanted = name.toLowerCase();
  const key = Object.keys(headers).find(item => item.toLowerCase() === wanted);
  const value = key ? headers[key] : "";
  return Array.isArray(value) ? value[0] : value || "";
}

function decodeHeader(headers, name) {
  const value = readHeader(headers, name);
  if (!value) return "";
  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
}

function parseJson(data) {
  if (data && typeof data === "object" && !(data instanceof ArrayBuffer)) return data;
  try {
    return JSON.parse(decodeUtf8(data));
  } catch {
    return null;
  }
}

function networkError(errMsg = "", token) {
  const denied = /domain list|domain.*legal|合法域名/i.test(errMsg);
  if (denied) {
    return new GatewayError(token
      ? "微信拦截了局域网地址，请用开发者工具的「真机调试」扫码重试。"
      : "微信拦截了语音服务地址，请检查 request 合法域名。", { transport: true });
  }
  if (/timeout|超时/i.test(errMsg)) return new GatewayError("语音服务响应超时，请重试。", { transport: true });
  return new GatewayError("连不上 Mac 的语音服务。请确认手机和 Mac 在同一网络，且语音服务窗口保持打开。", { transport: true });
}

// POST to the gateway. Always asks for an ArrayBuffer so audio replies arrive as raw bytes;
// JSON replies are decoded here. Resolves { json, audio, header }.
function post(path, data, { contentType = "application/json", header = {}, onTask } = {}) {
  const { url, token } = voiceGateway();
  if (!url) return Promise.reject(new GatewayError("请用微信扫描最新开发预览码，再试语音。"));
  const headers = { "Content-Type": contentType, ...header };
  if (token) headers["X-Corgi-Test-Token"] = token;
  return new Promise((resolve, reject) => {
    const task = wx.request({
      url: url + path,
      method: "POST",
      data,
      header: headers,
      responseType: "arraybuffer",
      timeout: 42000,
      success: ({ statusCode, data: body, header: responseHeader }) => {
        const type = readHeader(responseHeader, "content-type").toLowerCase();
        if (statusCode === 200 && type.startsWith("audio/")) {
          return resolve({ audio: body, json: null, header: responseHeader });
        }
        const json = parseJson(body);
        if (statusCode === 200 && json) return resolve({ audio: null, json, header: responseHeader });
        const message = decodeHeader(responseHeader, "x-corgi-error") || json?.error || "语音服务暂时不可用，请重试。";
        reject(new GatewayError(message, { status: statusCode }));
      },
      fail: ({ errMsg } = {}) => {
        if (/abort/i.test(errMsg || "")) return reject(new GatewayError("请求已取消。"));
        reject(networkError(errMsg, token));
      }
    });
    onTask?.(task);
  });
}

// Reply and (optionally) speech in one round trip.
async function chat({ text, history, speak, onTask }) {
  const { json, audio, header } = await post("/voice/chat", { text, history, speak }, { onTask });
  if (audio) {
    const reply = decodeHeader(header, "x-corgi-reply");
    if (!reply) throw new GatewayError("语音服务没有返回回复文字。");
    return { text: reply, audio };
  }
  if (!json?.text) throw new GatewayError("DeepSeek 没有返回回复。");
  return { text: json.text, audio: null, audioError: json.audioError || "" };
}

async function synthesize(text, { onTask } = {}) {
  const { audio } = await post("/voice/synthesize", { text }, { onTask });
  if (!audio || !audio.byteLength) throw new GatewayError("未收到语音，请重试。");
  return audio;
}

async function transcribeFile(filePath, { duration, onTask } = {}) {
  const audio = await new Promise((resolve, reject) => wx.getFileSystemManager().readFile({
    filePath,
    success: ({ data }) => resolve(data),
    fail: () => reject(new GatewayError("无法读取录音，请重试。"))
  }));
  const contentType = RECORD_FORMAT === "mp3" ? "audio/mpeg" : "application/octet-stream";
  const header = { "X-Corgi-Bitrate": String(RECORD_BITRATE) };
  if (Number.isFinite(duration) && duration > 0) header["X-Corgi-Duration-Ms"] = String(Math.round(duration));
  const { json } = await post("/voice/transcribe", audio, {
    contentType,
    header,
    onTask
  });
  if (!json?.text) throw new GatewayError("没听清刚才的话，请再说一次。");
  return json.text;
}

// Live transcription over a WebSocket: recorder frames are forwarded while the user is still
// speaking, so the transcript is ready moments after they let go.
function openStream({ onPartial } = {}) {
  const { url, token } = voiceGateway();
  let open = false;
  let closed = false;
  let stopSent = false;
  let frames = 0;
  let resultTimer = null;
  const pending = [JSON.stringify({ type: "start", format: RECORD_FORMAT, bitRate: RECORD_BITRATE })];
  let resolveResult;
  let rejectResult;
  const result = new Promise((resolve, reject) => {
    resolveResult = resolve;
    rejectResult = reject;
  });
  result.catch(() => {});

  function finish(error, text) {
    if (closed) return;
    closed = true;
    clearTimeout(resultTimer);
    try {
      task?.close({ code: 1000 });
    } catch {
      // Already closed.
    }
    if (error) rejectResult(error);
    else resolveResult(text);
  }

  function send(data) {
    if (closed) return;
    if (!open) {
      pending.push(data);
      return;
    }
    task.send({ data, fail: () => finish(new GatewayError("实时转写连接中断。", { transport: true })) });
  }

  let task = null;
  if (!url) {
    finish(new GatewayError("请用微信扫描最新开发预览码，再试语音。"));
  } else {
    task = wx.connectSocket({
      url: url.replace(/^http/, "ws") + "/voice/stream",
      header: token ? { "X-Corgi-Test-Token": token } : {},
      timeout: 8000,
      fail: ({ errMsg } = {}) => finish(networkError(errMsg, token))
    });
    task.onOpen(() => {
      if (closed) return;
      open = true;
      pending.splice(0).forEach(send);
    });
    task.onMessage(({ data }) => {
      const message = parseJson(data);
      if (!message) return;
      if (message.type === "partial" && message.text) onPartial?.(message.text);
      else if (message.type === "final") finish(null, message.text || "");
      else if (message.type === "error") finish(new GatewayError(message.message || "实时转写失败，请重试。"));
    });
    task.onError(({ errMsg } = {}) => finish(networkError(errMsg, token)));
    task.onClose(() => finish(new GatewayError("实时转写连接提前结束。", { transport: true })));
  }

  return {
    result,
    get frames() {
      return frames;
    },
    get failed() {
      return closed;
    },
    sendFrame(buffer) {
      if (!buffer || !buffer.byteLength) return;
      frames++;
      send(buffer);
    },
    stop() {
      if (stopSent || closed) return;
      stopSent = true;
      send(JSON.stringify({ type: "stop" }));
      resultTimer = setTimeout(() => finish(new GatewayError("转写超时，请重试。")), 15000);
    },
    cancel() {
      if (closed) return;
      if (open) send(JSON.stringify({ type: "cancel" }));
      finish(new GatewayError("录音已取消。"));
    }
  };
}

module.exports = {
  GatewayError,
  RECORD_FORMAT,
  RECORD_BITRATE,
  RECORD_FRAME_KB,
  chat,
  synthesize,
  transcribeFile,
  openStream,
  decodeUtf8
};
