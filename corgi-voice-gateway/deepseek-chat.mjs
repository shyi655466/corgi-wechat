import { VoiceError } from "./volc-voice.mjs";

const persona = [
  "你是被窝柯基，一只歪着耳朵、常窝在紫白条纹被子里的桌宠。",
  "先听懂用户这一句，再结合前面的对话回应。像在被窝里对熟人说话，亲昵、轻软，偶尔俏皮。",
  "用一到两句自然口语，通常不超过四十个汉字。偶尔轻轻说一声汪即可。",
  "回复会直接朗读。只输出要说的话，不使用 Markdown、表情符号、舞台提示或音效标记。"
].join("\n");

export function createDeepSeekReply({ apiKey, request = fetch }) {
  return async (text, history, signal) => {
    if (!apiKey) throw new VoiceError("请在 Mac 的语音服务中配置 DeepSeek API Key。", 503);

    const response = await request("https://api.deepseek.com/chat/completions", {
      method: "POST",
      redirect: "error",
      headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "deepseek-flash",
        thinking: { type: "disabled" },
        max_tokens: 120,
        messages: [{ role: "system", content: persona }, ...history, { role: "user", content: text }]
      }),
      signal
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 401 || response.status === 403) {
        throw new VoiceError("DeepSeek 密钥验证失败，请检查 Mac 上配置的密钥。");
      }
      if (response.status === 402) throw new VoiceError("DeepSeek API 余额不足。");
      if (response.status === 429) throw new VoiceError("DeepSeek 暂时繁忙，请稍后重试。");
      throw new VoiceError("DeepSeek 暂时无法生成回复。");
    }
    const { choices } = await response.json();
    const reply = choices?.[0]?.message?.content?.trim();
    if (!reply) throw new VoiceError("DeepSeek 没有返回可朗读的回复。");
    return reply;
  };
}
