import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { createMockReply, createMockVoice } from "../mock-voice.mjs";
import { createVoiceServer } from "../server.mjs";
import { createVolcVoice, VoiceError } from "../volc-voice.mjs";

// --- Fake Doubao ASR socket -------------------------------------------------

function asrResponse(text, final) {
  const payload = Buffer.from(JSON.stringify({ result: { text } }));
  const header = Buffer.from([0x11, (0x9 << 4) | (final ? 3 : 1), 0x10, 0x00]);
  const sequence = Buffer.alloc(4);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(payload.length);
  return Buffer.concat([header, sequence, size, payload]);
}

function parseClientFrame(frame) {
  const sequence = frame.readInt32BE(4);
  const final = (frame[1] & 0x0f) === 3;
  const body = gunzipSync(frame.subarray(12));
  return { type: frame[1] >> 4, sequence, final, body };
}

class FakeAsrSocket extends EventTarget {
  constructor() {
    super();
    this.readyState = 0;
    this.sent = [];
    setTimeout(() => {
      this.readyState = 1;
      this.dispatchEvent(new Event("open"));
    }, 5);
  }
  send(frame) {
    const parsed = parseClientFrame(frame);
    parsed.at = performance.now();
    this.sent.push(parsed);
    if (parsed.final) setTimeout(() => this.reply("你好柯基", true), 5);
  }
  reply(text, final) {
    const event = new Event("message");
    event.data = asrResponse(text, final);
    this.dispatchEvent(event);
  }
  close() {
    this.readyState = 3;
  }
}

function fakeVolc() {
  const sockets = [];
  const voice = createVolcVoice({
    apiKey: "test",
    openSocket: () => {
      const socket = new FakeAsrSocket();
      sockets.push(socket);
      return socket;
    }
  });
  return { voice, sockets };
}

test("whole-file recognition drains 200 ms packets every 100 ms (twice real time)", async () => {
  const { voice, sockets } = fakeVolc();
  const pcm = Buffer.alloc(32000); // 1 second of 16 kHz PCM
  const started = performance.now();
  const text = await voice.recognize(pcm, AbortSignal.timeout(5000));
  const elapsed = performance.now() - started;
  assert.equal(text, "你好柯基");
  const audio = sockets[0].sent.filter(frame => frame.type === 2);
  assert.equal(audio.length, 5);
  assert.ok(audio.every(frame => frame.body.length === 6400));
  assert.ok(audio.at(-1).final && audio.at(-1).sequence === -6);
  assert.ok(elapsed < 800, `1 s of audio took ${elapsed.toFixed(0)} ms`);
  const config = JSON.parse(sockets[0].sent[0].body);
  assert.equal(config.audio.format, "pcm");
});

test("streaming recognition forwards live audio and finishes right after stop", async () => {
  const { voice, sockets } = fakeVolc();
  const partials = [];
  const session = voice.openRecognition({ format: "mp3", bitRate: 32000, signal: AbortSignal.timeout(5000), onPartial: text => partials.push(text) });
  for (let i = 0; i < 4; i++) {
    session.push(Buffer.alloc(800)); // 200 ms of 32 kbps MP3
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  sockets[0].reply("你好", false);
  session.push(Buffer.alloc(300));
  const stoppedAt = performance.now();
  session.finish();
  assert.equal(await session.result, "你好柯基");
  assert.deepEqual(partials, ["你好"]);
  const frames = sockets[0].sent;
  assert.equal(JSON.parse(frames[0].body).audio.format, "mp3");
  const audio = frames.filter(frame => frame.type === 2);
  assert.equal(audio.reduce((sum, frame) => sum + frame.body.length, 0), 3500);
  assert.ok(audio.slice(0, -1).every(frame => !frame.final));
  assert.ok(audio.at(-1).final);
  assert.ok(audio.at(-1).at - stoppedAt < 50, "final packet should go out immediately after stop");
});

test("streaming adapts packet size when the recorder exceeds the declared bit rate", async () => {
  const { voice, sockets } = fakeVolc();
  const session = voice.openRecognition({ format: "mp3", bitRate: 32000, signal: AbortSignal.timeout(5000) });
  for (let i = 0; i < 7; i++) {
    session.push(Buffer.alloc(4000)); // 160 kbps actual vs 32 kbps declared
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  const stoppedAt = performance.now();
  session.finish();
  assert.equal(await session.result, "你好柯基");
  const audio = sockets[0].sent.filter(frame => frame.type === 2);
  assert.equal(audio.reduce((sum, frame) => sum + frame.body.length, 0), 28000);
  assert.ok(audio.at(-1).at - stoppedAt < 450, `drain took ${(audio.at(-1).at - stoppedAt).toFixed(0)} ms`);
});

test("whole-file MP3 with durationMs drains at twice real time even at high encoder bit rate", async () => {
  const { voice } = fakeVolc();
  const started = performance.now();
  // 24 KB of 192 kbps MP3 (1.0 s) declared as 32 kbps
  const text = await voice.recognize(Buffer.alloc(24000), AbortSignal.timeout(5000), {
    format: "mp3",
    bitRate: 32000,
    durationMs: 1000
  });
  const elapsed = performance.now() - started;
  assert.equal(text, "你好柯基");
  assert.ok(elapsed < 850, `1 s high-bitrate MP3 took ${elapsed.toFixed(0)} ms`);
});

test("aborting a recognition rejects and closes the upstream socket", async () => {
  const { voice, sockets } = fakeVolc();
  const controller = new AbortController();
  const session = voice.openRecognition({ signal: controller.signal });
  controller.abort(new VoiceError("取消", 499));
  await assert.rejects(session.result, /取消/);
  assert.equal(sockets[0].readyState, 3);
});

// --- HTTP + WebSocket gateway -----------------------------------------------

async function startServer(options = {}) {
  const voice = options.voice ?? createMockVoice({ latencyMs: 10 });
  const server = createVoiceServer(voice, { token: "secret", reply: createMockReply({ latencyMs: 10 }), ...options });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  return { server, url: `http://127.0.0.1:${port}` };
}

const auth = { "X-Corgi-Test-Token": "secret" };

test("/voice/chat returns the reply text and speech in one response", async t => {
  const { server, url } = await startServer();
  t.after(() => server.close());
  const response = await fetch(url + "/voice/chat", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ text: "你好", history: [] })
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "audio/mpeg");
  assert.match(decodeURIComponent(response.headers.get("x-corgi-reply")), /你好/);
  const audio = Buffer.from(await response.arrayBuffer());
  assert.equal(audio[0], 0xff);
});

test("/voice/chat keeps the reply when speech synthesis fails", async t => {
  const voice = createMockVoice({ latencyMs: 10 });
  voice.synthesize = async () => { throw new VoiceError("合成坏了"); };
  const { server, url } = await startServer({ voice });
  t.after(() => server.close());
  const response = await fetch(url + "/voice/chat", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ text: "你好" })
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.match(body.text, /你好/);
  assert.equal(body.audioError, "合成坏了");
});

test("/voice/chat with speak:false skips synthesis; errors carry X-Corgi-Error", async t => {
  const { server, url } = await startServer();
  t.after(() => server.close());
  const quiet = await fetch(url + "/voice/chat", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ text: "你好", speak: false })
  });
  assert.match((await quiet.json()).text, /你好/);

  const failed = await fetch(url + "/voice/chat", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ text: "模拟失败" })
  });
  assert.equal(failed.status, 502);
  assert.equal(decodeURIComponent(failed.headers.get("x-corgi-error")), "模拟的 DeepSeek 故障。");

  const forbidden = await fetch(url + "/voice/synthesize", { method: "POST", body: "{}" });
  assert.equal(forbidden.status, 403);
});

test("/voice/synthesize returns raw MP3 bytes, /voice/transcribe accepts MP3", async t => {
  const { server, url } = await startServer();
  t.after(() => server.close());
  const speech = await fetch(url + "/voice/synthesize", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ text: "晚安" })
  });
  assert.equal(speech.headers.get("content-type"), "audio/mpeg");
  assert.ok((await speech.arrayBuffer()).byteLength > 1000);

  const transcript = await fetch(url + "/voice/transcribe", {
    method: "POST",
    headers: { ...auth, "Content-Type": "audio/mpeg", "X-Corgi-Bitrate": "32000" },
    body: Buffer.alloc(8000)
  });
  assert.equal(transcript.status, 200);
  assert.match((await transcript.json()).text, /2\.0 秒/);
});

test("/voice/stream WebSocket streams audio and returns partial and final text", async t => {
  const { server, url } = await startServer();
  t.after(() => server.close());
  const ws = new WebSocket(url.replace("http", "ws") + "/voice/stream", { headers: auth });
  const messages = [];
  const finished = new Promise((resolve, reject) => {
    ws.addEventListener("message", event => {
      const message = JSON.parse(event.data);
      messages.push(message);
      if (message.type === "final") resolve();
      if (message.type === "error") reject(new Error(message.message));
    });
    ws.addEventListener("error", () => reject(new Error("socket error")));
  });
  await once(ws, "open");
  ws.send(JSON.stringify({ type: "start", format: "mp3", bitRate: 32000 }));
  for (let i = 0; i < 6; i++) ws.send(new Uint8Array(25000)); // 150 KB (>96 KB high-bitrate MP3)
  ws.send(JSON.stringify({ type: "stop" }));
  await finished;
  assert.equal(messages[0].type, "ready");
  assert.ok(messages.some(message => message.type === "partial"));
  assert.match(messages.at(-1).text, /37\.5 秒/);
});

test("/voice/stream rejects short recordings and bad tokens", async t => {
  const { server, url } = await startServer();
  t.after(() => server.close());
  const ws = new WebSocket(url.replace("http", "ws") + "/voice/stream", { headers: auth });
  await once(ws, "open");
  ws.send(JSON.stringify({ type: "start", format: "mp3", bitRate: 32000 }));
  ws.send(new Uint8Array(200));
  ws.send(JSON.stringify({ type: "stop" }));
  const errors = [];
  ws.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    if (message.type === "error") errors.push(message.message);
  });
  await once(ws, "close");
  assert.deepEqual(errors, ["录音太短，再说一次吧。"]);

  const denied = new WebSocket(url.replace("http", "ws") + "/voice/stream");
  await once(denied, "error");
});
