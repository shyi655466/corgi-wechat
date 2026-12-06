import { setTimeout as delay } from "node:timers/promises";
import { audioSpec, VoiceError } from "./volc-voice.mjs";

// Offline stand-ins for Doubao and DeepSeek, used by `server.mjs --mock` to exercise
// the mini program UI (recording, streaming, playback) without API keys.
const mockSentence = "你好呀小柯基，今天过得怎么样";

// One silent MPEG-1 Layer III frame: 128 kbps, 44.1 kHz, mono, 1152 samples (about 26 ms).
function silentMp3(seconds) {
  const frameBytes = 417;
  const frames = Math.max(8, Math.round(seconds / (1152 / 44100)));
  const audio = Buffer.alloc(frameBytes * frames);
  for (let i = 0; i < frames; i++) audio.set([0xff, 0xfb, 0x90, 0xc0], i * frameBytes);
  return audio;
}

export function createMockVoice({ latencyMs = 250 } = {}) {
  function openRecognition({ format = "pcm", bitRate, signal, onPartial } = {}) {
    const spec = audioSpec(format, bitRate);
    let received = 0;
    let finished = false;
    let settle;
    const result = new Promise((resolve, reject) => {
      settle = { resolve, reject };
      signal?.addEventListener("abort", () => reject(signal.reason ?? new VoiceError("转写已取消。", 499)), { once: true });
    });
    result.catch(() => {});
    return {
      result,
      push(chunk) {
        if (finished || !chunk?.length) return;
        const before = Math.floor(received / (spec.bytesPerSecond * 0.4));
        received += chunk.length;
        const after = Math.floor(received / (spec.bytesPerSecond * 0.4));
        if (after > before) onPartial?.([...mockSentence].slice(0, Math.min(after * 2, mockSentence.length)).join(""));
      },
      finish() {
        if (finished) return;
        finished = true;
        const seconds = (received / spec.bytesPerSecond).toFixed(1);
        delay(latencyMs, undefined, { signal }).then(
          () => settle.resolve(`${mockSentence}（模拟转写 ${seconds} 秒）`),
          () => {}
        );
      },
      cancel() {
        settle.reject(new VoiceError("转写已取消。", 499));
      }
    };
  }

  async function recognize(audio, signal, options) {
    const session = openRecognition({ ...options, signal });
    session.push(audio);
    session.finish();
    return session.result;
  }

  async function synthesize(text, signal) {
    await delay(latencyMs, undefined, { signal });
    return silentMp3(Math.min(6, 0.6 + [...text].length * 0.12));
  }

  return { recognize, openRecognition, synthesize };
}

export function createMockReply({ latencyMs = 300 } = {}) {
  return async (text, history, signal) => {
    await delay(latencyMs, undefined, { signal });
    if (/模拟失败/.test(text)) throw new VoiceError("模拟的 DeepSeek 故障。");
    return `汪！我听到你说「${[...text].slice(0, 16).join("")}」啦。这是第 ${history.length / 2 + 1} 轮模拟回复。`;
  };
}
