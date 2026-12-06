import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { gunzipSync, gzipSync } from "node:zlib";

const asrUrl = "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async";
const ttsOrigin = "https://voice.cn-beijing.volces.com";
const audioPacketBytes = 6400; // 200 ms, 16 kHz, signed 16-bit mono PCM.
const maxAudioOutput = 4 * 1024 * 1024;

export class VoiceError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

export function buildAsrFrame(type, sequence, payload, final = false) {
  const compressed = gzipSync(payload);
  const header = Buffer.alloc(12);
  header[0] = 0x11;
  header[1] = (type << 4) | (final ? 3 : 1);
  header[2] = type === 1 ? 0x11 : 0x01;
  header.writeInt32BE(final ? -sequence : sequence, 4);
  header.writeUInt32BE(compressed.length, 8);
  return Buffer.concat([header, compressed]);
}

export function decodeAsrFrame(frame) {
  const bytes = Buffer.from(frame);
  const headerSize = (bytes[0] & 0x0f) * 4;
  if (headerSize < 4 || headerSize > bytes.length) throw new Error("Invalid ASR frame header.");
  const type = bytes[1] >> 4;
  const flags = bytes[1] & 0x0f;
  const final = Boolean(flags & 2);
  let offset = headerSize + (flags & 1 ? 4 : 0) + (flags & 4 ? 4 : 0);
  if (type === 0x0f) {
    const code = bytes.readUInt32BE(offset);
    throw new VoiceError(`豆包转写失败（${code}），请检查语音服务配置或稍后重试。`);
  }
  if (type !== 0x09) return { final: false, text: "" };
  const size = bytes.readUInt32BE(offset);
  offset += 4;
  if (offset + size > bytes.length) throw new Error("Invalid ASR payload length.");
  if (size === 0) return { final, text: "" };
  const data = bytes.subarray(offset, offset + size);
  const body = (bytes[2] & 0x0f) === 1 ? gunzipSync(data, { maxOutputLength: 1024 * 1024 }) : data;
  const { result } = JSON.parse(body.toString("utf8"));
  const text = Array.isArray(result) ? result.map(item => item.text || "").join("") : result?.text;
  return { final, text: typeof text === "string" ? text.trim() : "" };
}

export function createVolcVoice({ apiKey, voiceId, openSocket = (url, options) => new WebSocket(url, options), request = fetch }) {
  function checkKey() {
    if (!apiKey) throw new VoiceError("请先在本机语音服务中配置豆包语音 API Key。", 503);
  }

  async function recognize(pcm, signal) {
    checkKey();
    signal.throwIfAborted();
    const id = randomUUID();
    const stayingOpen = new AbortController();
    const uploadSignal = AbortSignal.any([signal, stayingOpen.signal]);
    const socket = openSocket(asrUrl, {
      headers: {
        "X-Api-Key": apiKey,
        "X-Api-Resource-Id": "volc.seedasr.sauc.duration",
        "X-Api-Request-Id": id,
        "X-Api-Connect-Id": id,
        "X-Api-Sequence": "-1"
      }
    });
    socket.binaryType = "arraybuffer";

    let abort;
    try {
      return await new Promise((resolve, reject) => {
        let transcript = "";
        abort = () => reject(signal.reason);
        signal.addEventListener("abort", abort, { once: true });
        socket.addEventListener("error", () => reject(new VoiceError("无法连接豆包转写，请检查语音密钥、服务权限和网络。")));
        socket.addEventListener("close", () => reject(new VoiceError("豆包转写连接提前结束，请重试。")));
        socket.addEventListener("message", event => {
          try {
            const message = decodeAsrFrame(event.data);
            if (message.text) transcript = message.text;
            if (message.final) resolve(transcript);
          } catch (error) {
            reject(error);
          }
        });
        socket.addEventListener("open", async () => {
          try {
            const settings = {
              user: { uid: "bedside-corgi" },
              audio: { format: "pcm", codec: "raw", rate: 16000, bits: 16, channel: 1 },
              request: { model_name: "bigmodel", enable_itn: true, enable_punc: true, result_type: "full" }
            };
            socket.send(buildAsrFrame(1, 1, Buffer.from(JSON.stringify(settings))));
            for (let offset = 0, sequence = 2; offset < pcm.length; offset += audioPacketBytes, sequence++) {
              uploadSignal.throwIfAborted();
              const end = Math.min(offset + audioPacketBytes, pcm.length);
              socket.send(buildAsrFrame(2, sequence, pcm.subarray(offset, end), end === pcm.length));
              if (end < pcm.length) await delay(200, undefined, { signal: uploadSignal });
            }
          } catch (error) {
            reject(error);
          }
        });
      });
    } finally {
      signal.removeEventListener("abort", abort);
      stayingOpen.abort();
      if (socket.readyState < 2) socket.close();
    }
  }

  async function synthesize(text, signal) {
    checkKey();
    const voice = voiceId || "multi_female_tuanzi_v3_uranus_bigtts";
    const response = await request(`${ttsOrigin}/api/v3/text-to-speech/${encodeURIComponent(voice)}/streaming`, {
      method: "POST",
      redirect: "error",
      headers: {
        "X-Api-Key": apiKey,
        "X-Request-Id": randomUUID(),
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        text,
        model_id: "doubao-seed-tts-3.0",
        output_format: { format: "mp3", sample_rate: 24000, bit_rate: 64000 },
        voice_settings: {
          speed: 0.92,
          volume: 0.98,
          pitch: 1,
          instructions: ["像一只躲在被窝里和熟人说话的小柯基。声音轻软，亲昵，带一点俏皮。短句之间自然停顿，语气词说得轻一点。"]
        },
        enable_subtitle: false
      }),
      signal
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 401 || response.status === 403) {
        throw new VoiceError("豆包合成鉴权失败，请检查语音密钥及语音合成 3.0 权限。");
      }
      if (response.status === 429) throw new VoiceError("豆包合成暂时受限，请检查用量或稍后重试。");
      throw new VoiceError(`豆包合成未成功（HTTP ${response.status}），请检查音色及语音服务套餐。`);
    }
    return parseSynthesis(response.body);
  }

  return { recognize, synthesize };
}

export async function parseSynthesis(stream) {
  const decoder = new TextDecoder();
  let pending = "";
  let size = 0;
  let final = false;
  const chunks = [];

  function readEvent(line) {
    if (!line.trim() || final) return;
    const event = JSON.parse(line);
    if (event.event === "error") throw new VoiceError("豆包语音合成失败，请检查语音服务配置或套餐。");
    if (event.event === "audio" && typeof event.audio === "string") {
      const audio = Buffer.from(event.audio, "base64");
      size += audio.length;
      if (size > maxAudioOutput) throw new VoiceError("合成音频过长，请缩短输入。");
      chunks.push(audio);
    }
    final = event.event === "final" && event.is_final === true
      && event.reason === "TTS_STREAM_FINAL_REASON_CLOSED";
  }

  for await (const bytes of stream) {
    pending += decoder.decode(bytes, { stream: true });
    const lines = pending.split("\n");
    pending = lines.pop();
    for (const line of lines) readEvent(line);
    if (final) break;
    if (pending.length > maxAudioOutput * 2) throw new VoiceError("豆包合成返回的数据过长。");
  }
  if (!final) readEvent(pending + decoder.decode());
  if (!final || size === 0) throw new VoiceError("未收到完整的合成音频，请重试。");
  return Buffer.concat(chunks, size);
}
