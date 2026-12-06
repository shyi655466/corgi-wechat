const { corgiReply } = require("../../utils/corgi-reply");
const { getSheetPath } = require("../../utils/pet-sheets");
const { voiceGateway } = require("../../utils/voice-config");

let recorder;
let recordingPage;
let nextClip = 0;

function getRecorder() {
  if (recorder) return recorder;
  recorder = wx.getRecorderManager();
  recorder.onStart(() => recordingPage?.recordingStarted());
  recorder.onStop(result => {
    const page = recordingPage;
    recordingPage = null;
    page?.recordingStopped(result);
  });
  recorder.onError(() => {
    const page = recordingPage;
    recordingPage = null;
    if (page?.isCurrent(page.recordingToken)) page.fail("无法录音，请检查麦克风权限后重试。");
  });
  return recorder;
}

Page({
  data: {
    draft: "",
    messages: [],
    lastMessage: "",
    status: "",
    error: false,
    permissionDenied: false,
    busy: false,
    recording: false,
    playingId: 0,
    petPose: "idle",
    petLook: "",
    petSheet: "",
    stageActive: false
  },

  onLoad() {
    this.token = 0;
    this.lastId = 0;
    this.clips = new Map();
    this.dialogue = [];
    this.petTouchId = null;
    getSheetPath(1).then(path => {
      if (!this.closed) this.setData({ petSheet: path });
    }).catch(() => {});
  },

  onShow() {
    this.visible = true;
    this.setData({ stageActive: true });
  },

  onReady() {
    this.measurePetScene();
  },

  onResize() {
    this.measurePetScene();
  },

  onHide() {
    this.visible = false;
    this.petTouchId = null;
    this.resetPetLook();
    this.token++;
    this.task?.abort();
    this.task = null;
    if (recordingPage === this) recorder.stop();
    this.stopPlayback();
    this.setData({
      busy: false, recording: false, playingId: 0, status: "", error: false,
      petPose: "idle", petLook: "", stageActive: false
    });
  },

  onUnload() {
    this.closed = true;
    this.visible = false;
    this.resetPetLook();
    this.token++;
    this.task?.abort();
    if (recordingPage === this) recorder.stop();
    this.stopPlayback();
    for (const filePath of this.clips.values()) this.deleteClip(filePath);
  },

  measurePetScene() {
    this.createSelectorQuery().select(".pet-stage-scene").boundingClientRect(rect => {
      if (!this.closed && rect?.width && rect.height) this.petScene = rect;
    }).exec();
  },

  setPetLook(x, y) {
    const horizontal = Math.max(-1, Math.min(1, x));
    const vertical = Math.max(-1, Math.min(1, y));
    const look = `translate(${Math.round(horizontal * 9)}px, ${Math.round(vertical * 7)}px) rotate(${Math.round(horizontal * 6)}deg)`;
    if (look !== this.data.petLook) this.setData({ petLook: look });
  },

  resetPetLook() {
    clearTimeout(this.petLookTimer);
    if (this.visible && this.data.petLook) this.setData({ petLook: "" });
  },

  glanceAt(x, y) {
    if (!this.visible || this.petTouchId !== null) return;
    clearTimeout(this.petLookTimer);
    this.setPetLook(x, y);
    this.petLookTimer = setTimeout(() => this.resetPetLook(), 640);
  },

  petLookX(x) {
    const scene = this.petScene;
    return scene && Number.isFinite(x) ? ((x - scene.left) / scene.width) * 2 - 1 : -0.35;
  },

  lookAtTouch(touch) {
    const scene = this.petScene;
    const x = touch.clientX ?? touch.pageX;
    const y = touch.clientY ?? touch.pageY;
    if (!scene || !Number.isFinite(x) || !Number.isFinite(y)) return;
    this.setPetLook(this.petLookX(x), ((y - scene.top) / scene.height) * 2 - 0.9);
  },

  onPetTouchStart(event) {
    const touch = event.changedTouches?.[0];
    if (!this.visible || !touch || this.petTouchId !== null) return;
    this.petTouchId = touch.identifier;
    this.petTouchUpdatedAt = -Infinity;
    clearTimeout(this.petLookTimer);
    this.lookAtTouch(touch);
  },

  onPetTouchMove(event) {
    const now = Date.now();
    if (this.petTouchId === null || now - this.petTouchUpdatedAt < 32) return;
    const touch = event.changedTouches?.find(item => item.identifier === this.petTouchId);
    if (!touch) return;
    this.petTouchUpdatedAt = now;
    this.lookAtTouch(touch);
  },

  onPetTouchEnd(event) {
    if (this.petTouchId === null || event.touches?.some(touch => touch.identifier === this.petTouchId)) return;
    this.petTouchId = null;
    this.resetPetLook();
  },

  onDraftFocus() {
    this.glanceAt(0.3, 1);
  },

  onDraft(event) {
    this.setData({ draft: event.detail.value });
  },

  isCurrent(token) {
    return this.visible && token === this.token;
  },

  begin(status, petPose = "thinking") {
    this.stopPlayback();
    this.setData({ busy: true, status, error: false, petPose });
    return ++this.token;
  },

  fail(status) {
    if (!this.visible) return;
    this.stopPlayback();
    if (this.petTouchId === null) this.resetPetLook();
    this.setData({ status, error: true, busy: false, recording: false, petPose: "idle" });
  },

  addMessage(kind, text, note = "") {
    const id = ++this.lastId;
    const messages = [...this.data.messages, { id, kind, text, note, audio: false }];
    if (messages.length > 30) {
      const removed = messages.shift();
      const clip = this.clips.get(removed.id);
      if (clip) this.deleteClip(clip);
      this.clips.delete(removed.id);
    }
    this.setData({ messages, lastMessage: "message-" + id });
    return id;
  },

  deleteClip(filePath) {
    wx.getFileSystemManager().unlink({ filePath, fail() {} });
  },

  async onRecordTap() {
    if (this.data.recording) {
      this.setData({ recording: false, petPose: "thinking", status: "正在结束录音…" });
      recorder.stop();
      return;
    }
    if (this.data.busy) return;
    if (!voiceGateway().url) return this.fail("请用微信扫描最新开发预览码，再试录音。");
    if (recordingPage) return this.fail("录音正在结束，请稍后再试。");
    const token = this.begin("正在申请麦克风权限…", "idle");
    try {
      await new Promise((resolve, reject) => wx.authorize({ scope: "scope.record", success: resolve, fail: reject }));
    } catch {
      if (this.isCurrent(token)) {
        this.setData({ permissionDenied: true });
        this.fail("请允许使用麦克风后再录音。");
      }
      return;
    }
    if (!this.isCurrent(token)) return;
    this.setData({ permissionDenied: false });
    try {
      const manager = getRecorder();
      this.recordingToken = token;
      recordingPage = this;
      manager.start({ duration: 20000, sampleRate: 16000, numberOfChannels: 1, encodeBitRate: 48000, format: "PCM" });
    } catch {
      recordingPage = null;
      this.fail("无法启动录音，请重试。");
    }
  },

  onMicSettings() {
    wx.openSetting({
      success: ({ authSetting }) => {
        if (this.visible && authSetting["scope.record"]) {
          this.setData({ status: "", error: false, permissionDenied: false });
        }
      }
    });
  },

  recordingStarted() {
    if (this.isCurrent(this.recordingToken)) {
      this.setData({ recording: true, petPose: "listening", status: "正在听你说话，最长 20 秒。" });
      this.glanceAt(0, -1);
    } else {
      recorder.stop();
    }
  },

  async recordingStopped({ tempFilePath, duration }) {
    const token = this.recordingToken;
    if (!this.isCurrent(token)) return;
    if (!tempFilePath || (typeof duration === "number" && duration < 300)) {
      return this.fail("录音太短，再说一次吧。");
    }
    this.setData({ recording: false, petPose: "thinking", status: "正在转写录音…" });
    try {
      const pcm = await new Promise((resolve, reject) => wx.getFileSystemManager().readFile({
        filePath: tempFilePath,
        success: ({ data }) => resolve(data),
        fail: () => reject(new Error("无法读取录音，请重试。"))
      }));
      if (!this.isCurrent(token)) return;
      const { text } = await this.post("/voice/transcribe", pcm, "application/octet-stream");
      if (!this.isCurrent(token)) return;
      if (!text) throw new Error("没听清刚才的话，请再说一次。");
      this.replyTo(text, token);
    } catch (error) {
      if (this.isCurrent(token)) this.fail(error.message);
    }
  },

  onSendText() {
    const text = this.data.draft.trim();
    if (this.data.busy || !text) return;
    this.setData({ draft: "" });
    this.replyTo(text, this.begin("柯基正在想怎么回你…"));
  },

  async replyTo(text, token) {
    this.addMessage("user", text);
    this.setData({ status: "柯基正在想怎么回你…" });
    let reply;
    let note = "";
    try {
      ({ text: reply } = await this.post("/voice/reply", { text, history: this.dialogue }));
      if (!this.isCurrent(token)) return;
      if (!reply) throw new Error("DeepSeek 没有返回回复。");
    } catch (error) {
      if (!this.isCurrent(token)) return;
      reply = corgiReply(text);
      note = error.message + "已使用柯基的内置台词。";
    }
    this.dialogue.push({ role: "user", content: text }, { role: "assistant", content: reply });
    this.dialogue = this.dialogue.slice(-8);
    const id = this.addMessage("corgi", reply, note);
    this.generateSpeech(id, reply, token);
  },

  onReadText() {
    const text = this.data.draft.trim();
    if (this.data.busy || !text) return;
    const id = this.addMessage("read", text);
    this.generateSpeech(id, text, this.begin("正在生成朗读语音…"));
  },

  onListen(event) {
    if (this.data.busy) return;
    const id = Number(event.currentTarget.dataset.id);
    if (this.data.playingId === id) {
      this.stopPlayback();
      if (this.petTouchId === null) this.resetPetLook();
      return;
    }
    const clip = this.clips.get(id);
    const message = clip ? null : this.data.messages.find(item => item.id === id);
    if (!clip && !message) return;
    this.glanceAt(this.petLookX(event.detail?.x), 0.85);
    if (clip) {
      this.playClip(id, clip);
    } else {
      this.generateSpeech(id, message.text, this.begin("正在生成语音…"));
    }
  },

  async generateSpeech(id, text, token) {
    this.setData({ status: "正在生成语音…" });
    try {
      const { audioBase64 } = await this.post("/voice/synthesize", { text });
      if (!this.isCurrent(token)) return;
      if (!audioBase64) throw new Error("未收到语音，请重试。");
      const filePath = wx.env.USER_DATA_PATH + "/corgi-voice-" + Date.now() + "-" + (++nextClip) + ".mp3";
      await new Promise((resolve, reject) => wx.getFileSystemManager().writeFile({
        filePath, data: audioBase64, encoding: "base64", success: resolve,
        fail: () => reject(new Error("无法保存播放文件，请重试。"))
      }));
      if (!this.isCurrent(token)) {
        this.deleteClip(filePath);
        return;
      }
      this.clips.set(id, filePath);
      this.setData({
        messages: this.data.messages.map(message => message.id === id ? { ...message, audio: true } : message),
        busy: false,
        status: ""
      });
      this.playClip(id, filePath);
    } catch (error) {
      if (this.isCurrent(token)) this.fail(error.message);
    }
  },

  stopPlayback() {
    if (!this.player) return;
    const player = this.player;
    this.player = null;
    player.destroy();
    if (this.visible) this.setData({ playingId: 0, petPose: "idle", status: "" });
  },

  playClip(id, path) {
    this.stopPlayback();
    try {
      const player = wx.createInnerAudioContext();
      this.player = player;
      const reset = () => {
        if (this.player === player) this.stopPlayback();
      };
      player.onPlay(() => {
        if (this.visible && this.player === player) {
          this.setData({ petPose: "speaking", status: "" });
        }
      });
      player.onEnded(reset);
      player.onStop(reset);
      player.onPause(reset);
      player.onError(() => {
        if (this.player !== player) return;
        this.fail("语音播放失败，可以再点一次播放。");
      });
      this.setData({ playingId: id, petPose: "thinking", status: "正在准备播放…", error: false });
      player.src = path;
      player.play();
    } catch {
      this.stopPlayback();
      this.fail("语音播放失败，请重试。");
    }
  },

  post(path, data, contentType = "application/json") {
    const { url, token } = voiceGateway();
    if (!url) return Promise.reject(new Error("请用微信扫描最新开发预览码，再试语音。"));
    const header = { "Content-Type": contentType };
    if (token) header["X-Corgi-Test-Token"] = token;
    return new Promise((resolve, reject) => {
      const task = wx.request({
        url: url + path,
        method: "POST",
        data,
        header,
        timeout: 42000,
        success: ({ statusCode, data }) => {
          if (statusCode === 200 && data && typeof data === "object") resolve(data);
          else reject(new Error(data?.error || "语音服务暂时不可用，请重试。"));
        },
        fail: ({ errMsg } = {}) => {
          const denied = /domain list|domain.*legal|合法域名/i.test(errMsg || "");
          reject(new Error(denied
            ? (token ? "微信拦截了局域网地址，请用开发者工具的「真机调试」扫码重试。" : "微信拦截了语音服务地址，请检查 request 合法域名。")
            : "连不上 Mac 的语音服务。请确认手机和 Mac 在同一网络，且语音服务窗口保持打开。"));
        },
        complete: () => {
          if (this.task === task) this.task = null;
        }
      });
      this.task = task;
    });
  }
});
