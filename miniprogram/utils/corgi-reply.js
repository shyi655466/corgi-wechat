function corgiReply(text) {
  if (/晚安|困了|睡觉|休息/.test(text)) return "晚安呀。被窝给你留一半。";
  if (/难过|伤心|好累|不开心|压力|焦虑/.test(text)) return "过来靠一会儿吧。我在呢。";
  if (/早安|早上好/.test(text)) return "早呀！等我伸个懒腰。";
  if (/你好|哈[啰喽]|在吗|嗨/.test(text)) return "汪，我在被窝里呢。";
  if (/想你|喜欢你|抱抱|摸摸/.test(text)) return "好呀。这只歪耳朵给你摸。";
  if (/你是谁|你叫|叫什么|你是/.test(text)) return "我是被窝柯基。这床条纹被是我的。";
  if (/谢谢|感谢/.test(text)) return "嘿嘿。不客气呀。";
  if (/开心|高兴|好棒/.test(text)) return "我也开心！给你看看我的肚皮。";
  return "嗯嗯。我在听呢。";
}

module.exports = { corgiReply };
