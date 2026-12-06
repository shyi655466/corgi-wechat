import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { pathToFileURL } from "node:url";
import { createDeepSeekReply } from "./deepseek-chat.mjs";
import { prepareLan } from "./lan.mjs";
import { createMockReply, createMockVoice } from "./mock-voice.mjs";
import { audioSpec, createVolcVoice, VoiceError } from "./volc-voice.mjs";
import { acceptWebSocket, rejectUpgrade } from "./ws-lite.mjs";

const maxRecordingSeconds = 20;
const maxPcmBytes = maxRecordingSeconds * 16000 * 2;
// Some platform MP3 encoders ignore encodeBitRate and record up to ~192-256 kbps.
const maxMp3Bytes = maxRecordingSeconds * 256000 / 8;
const maxTextLength = 400;
const maxHistoryMessages = 8;
const streamLifetimeMs = 45_000;

async function readBody(request, maxBytes) {
  if (Number(request.headers["content-length"]) > maxBytes) {
    request.resume();
    throw new VoiceError("提交的内容过长。", 413);
  }
  const chunks = [];
  let count = 0;
  // Finish draining the HTTP request so the client can receive a 413.
  for await (const chunk of request) {
    count += chunk.length;
    if (count <= maxBytes) chunks.push(chunk);
  }
  if (count > maxBytes) throw new VoiceError("提交的内容过长。", 413);
  return Buffer.concat(chunks, count);
}

function contentType(request) {
  return request.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase() || "";
}

function requireType(request, expected) {
  if (contentType(request) !== expected) {
    request.resume();
    throw new VoiceError("提交的内容格式有误。", 415);
  }
}

async function readJson(request, maxBytes = 8192) {
  requireType(request, "application/json");
  const body = await readBody(request, maxBytes);
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    throw new VoiceError("请提交有效的文字。", 400);
  }
}

function checkedText(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || [...text].length > maxTextLength) {
    throw new VoiceError("请填写 1 至 400 字。", 400);
  }
  return text;
}

function checkedHistory(history = []) {
  if (!Array.isArray(history) || history.length > maxHistoryMessages || history.length % 2) {
    throw new VoiceError("对话记录格式有误。", 400);
  }
  return history.map((message, index) => {
    const role = index % 2 === 0 ? "user" : "assistant";
    if (message?.role !== role) throw new VoiceError("对话记录格式有误。", 400);
    return { role, content: checkedText(message.content) };
  });
}

// Minimum audio worth sending to the recognizer (about 0.3 s).
function minAudioBytes(spec) {
  return Math.round(spec.bytesPerSecond * 0.3);
}

function errorMessage(error, fallback = "语音服务暂时无法使用，请稍后重试。") {
  return error instanceof VoiceError ? error.message : fallback;
}

function send(response, status, body) {
  if (response.destroyed || response.headersSent) return;
  const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
  // Binary clients (responseType: arraybuffer) can read the error without decoding the body.
  if (body?.error) headers["X-Corgi-Error"] = encodeURIComponent(body.error);
  response.writeHead(status, headers);
  response.end(JSON.stringify(body));
}

function sendAudio(response, audio, headers = {}) {
  if (response.destroyed || response.headersSent) return;
  response.writeHead(200, {
    "Content-Type": "audio/mpeg",
    "Content-Length": audio.length,
    "Cache-Control": "no-store",
    ...headers
  });
  response.end(audio);
}

function handleStream(ws, voice) {
  const controller = new AbortController();
  let session = null;
  let spec = null;
  let bytes = 0;
  let stopped = false;
  let done = false;

  const lifetime = setTimeout(() => fail("录音时间过长，请重试。"), streamLifetimeMs);
  function reply(message) {
    if (!done && ws.open) ws.send(JSON.stringify(message));
  }
  function end() {
    if (done) return;
    done = true;
    clearTimeout(lifetime);
    controller.abort();
    ws.close(1000);
  }
  function fail(message) {
    reply({ type: "error", message });
    end();
  }

  ws.on("close", () => {
    done = true;
    clearTimeout(lifetime);
    controller.abort();
  });
  ws.on("message", (data, binary) => {
    if (done) return;
    if (binary) {
      if (!session || stopped) return;
      bytes += data.length;
      const maxBytes = spec.format === "mp3" ? maxMp3Bytes : maxPcmBytes;
      if (bytes > maxBytes) return fail("录音过长，请分几次说。");
      session.push(data);
      return;
    }
    let message;
    try {
      message = JSON.parse(data);
    } catch {
      return fail("录音数据格式有误。");
    }
    if (message?.type === "start" && !session) {
      try {
        spec = audioSpec(message.format, Number(message.bitRate));
        session = voice.openRecognition({
          format: spec.format,
          bitRate: Number(message.bitRate),
          signal: controller.signal,
          onPartial: text => reply({ type: "partial", text })
        });
      } catch (error) {
        return fail(errorMessage(error));
      }
      session.result.then(text => {
        if (!text) return fail("没听清刚才的话，请再说一次。");
        reply({ type: "final", text });
        end();
      }, error => {
        if (!done) fail(errorMessage(error, "豆包转写暂时无法使用，请重试。"));
      });
      reply({ type: "ready" });
    } else if (message?.type === "stop" && session && !stopped) {
      if (bytes < minAudioBytes(spec)) return fail("录音太短，再说一次吧。");
      stopped = true;
      session.finish();
    } else if (message?.type === "cancel") {
      end();
    }
  });
}

export function createVoiceServer(voice, { token, configured = true, reply, chatConfigured = Boolean(reply) } = {}) {
  const expected = token && Buffer.from(token);
  function authorized(request) {
    if (!expected) return true;
    const provided = Buffer.from(request.headers["x-corgi-test-token"] || "");
    return provided.length === expected.length && timingSafeEqual(provided, expected);
  }

  const server = createServer({ requestTimeout: 10_000, headersTimeout: 10_000 }, async (request, response) => {
    const canceled = new AbortController();
    response.once("close", () => canceled.abort());
    const timeout = AbortSignal.timeout(38_000);
    const signal = AbortSignal.any([canceled.signal, timeout]);
    try {
      if (request.method === "GET" && request.url === "/voice/health") {
        return send(response, 200, { ready: true, configured, chatConfigured, stream: Boolean(voice.openRecognition) });
      }
      if (request.method !== "POST") return send(response, 404, { error: "语音接口不存在。" });
      if (!authorized(request)) {
        request.resume();
        return send(response, 403, { error: "预览码已过期，请在微信开发者工具重新生成预览码。" });
      }
      if (request.url === "/voice/transcribe") {
        const type = contentType(request);
        const format = type === "audio/mpeg" ? "mp3" : type === "application/octet-stream" ? "pcm" : null;
        if (!format) {
          request.resume();
          throw new VoiceError("提交的内容格式有误。", 415);
        }
        const bitRate = Number(request.headers["x-corgi-bitrate"]) || undefined;
        const durationMs = Number(request.headers["x-corgi-duration-ms"]) || undefined;
        const spec = audioSpec(format, bitRate);
        const audio = await readBody(request, format === "mp3" ? maxMp3Bytes : maxPcmBytes);
        if (audio.length < minAudioBytes(spec) || (format === "pcm" && audio.length % 2)) {
          throw new VoiceError("录音太短或格式无效，请再说一次。", 400);
        }
        const text = await voice.recognize(audio, signal, { format, bitRate, durationMs });
        if (!text) throw new VoiceError("没听清刚才的话，请再说一次。", 422);
        return send(response, 200, { text });
      }
      if (request.url === "/voice/synthesize") {
        const input = await readJson(request);
        const audio = await voice.synthesize(checkedText(input?.text), signal);
        return sendAudio(response, audio);
      }
      if (request.url === "/voice/chat" || request.url === "/voice/reply") {
        if (!reply) throw new VoiceError("请在 Mac 的语音服务中配置 DeepSeek API Key。", 503);
        const input = await readJson(request, 24_576);
        const text = await reply(checkedText(input?.text), checkedHistory(input?.history), signal);
        if (request.url === "/voice/reply" || input?.speak === false) return send(response, 200, { text });
        // Reply and speech in one round trip: audio in the body, reply text in a header.
        let audio;
        try {
          audio = await voice.synthesize(text, signal);
        } catch (error) {
          if (signal.aborted) throw error;
          return send(response, 200, { text, audioError: errorMessage(error, "语音合成暂时无法使用。") });
        }
        return sendAudio(response, audio, { "X-Corgi-Reply": encodeURIComponent(text) });
      }
      return send(response, 404, { error: "语音接口不存在。" });
    } catch (error) {
      if (canceled.signal.aborted) return;
      if (timeout.aborted) return send(response, 504, { error: "语音服务响应超时，请重试。" });
      if (error instanceof VoiceError) return send(response, error.status, { error: error.message });
      return send(response, 502, { error: "语音服务暂时无法使用，请稍后重试。" });
    }
  });

  server.on("upgrade", (request, socket, head) => {
    socket.on("error", () => socket.destroy());
    if (new URL(request.url, "http://gateway").pathname !== "/voice/stream") return rejectUpgrade(socket, 404, "Not Found");
    if (!authorized(request)) return rejectUpgrade(socket, 403, "Forbidden");
    const ws = acceptWebSocket(request, socket, head);
    if (!ws) return;
    if (!voice.openRecognition) {
      ws.send(JSON.stringify({ type: "error", message: "语音服务不支持实时转写。" }));
      return ws.close(1011);
    }
    handleStream(ws, voice);
  });
  return server;
}

function run() {
  const lanMode = process.argv.includes("--lan");
  const prepareOnly = process.argv.includes("--prepare-lan");
  const mock = process.argv.includes("--mock");
  const lan = lanMode || prepareOnly ? prepareLan() : null;
  if (prepareOnly) {
    console.log("小程序局域网测试地址  " + lan.url);
    return;
  }
  const apiKey = process.env.DOUBAO_VOICE_API_KEY?.trim();
  const deepSeekKey = process.env.DEEPSEEK_API_KEY?.trim();
  const voiceId = process.env.DOUBAO_VOICE_ID?.trim();
  const server = createVoiceServer(mock ? createMockVoice() : createVolcVoice({ apiKey, voiceId }), {
    token: lan?.token,
    configured: mock || Boolean(apiKey),
    reply: mock ? createMockReply() : deepSeekKey ? createDeepSeekReply({ apiKey: deepSeekKey }) : undefined
  });
  server.on("error", error => {
    console.error(error.code === "EADDRINUSE" ? "语音端口 8791 已占用。" : "语音服务启动失败。");
    process.exitCode = 1;
  });
  server.listen(8791, lan?.host || "127.0.0.1", () => {
    console.log("被窝柯基语音服务  " + (lan?.url || "http://127.0.0.1:8791"));
    if (mock) {
      console.log("模拟模式：转写、回复和合成都是本地假数据，只用于界面测试。");
      return;
    }
    if (lan) console.log("请保持本窗口打开。手机可以先用浏览器打开 " + lan.url + "/voice/health 检查连接。");
    if (!apiKey) console.log("尚未配置 DOUBAO_VOICE_API_KEY，语音识别和合成需要此密钥。");
    console.log(deepSeekKey ? "DeepSeek 对话已配置。" : "尚未配置 DEEPSEEK_API_KEY，小程序将使用内置台词。");
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    run();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
