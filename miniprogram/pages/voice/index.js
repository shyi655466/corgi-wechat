const { corgiReply } = require("../../utils/corgi-reply");
const { getSheetPath } = require("../../utils/pet-sheets");
const { voiceGateway, isDevBuild } = require("../../utils/voice-config");
const voiceApi = require("../../utils/voice-api");

const HISTORY_KEY = "corgi-voice-history-v1";
const AUTO_SPEAK_KEY = "corgi-voice-auto-speak";
const MAX_MESSAGES = 30;
const MAX_RECORD_MS = 20000;
const MIN_RECORD_MS = 500;
const CANCEL_DISTANCE = 60;

let recorder;
let recordingPage;
let nextClip = 0;

function getRecorder() {
  if (recorder) return recorder;
  recorder = wx.getRecorderManager();
  recorder.onStart(() => recordingPage?.recordingStarted());
  recorder.onFrameRecorded(frame => recordingPage?.recordingFrame(frame));
  recorder.onStop(result => {
    const page = recordingPage;
    recordingPage = null;
    page?.recordingStopped(result);
  });
  recorder.onError(() => {
    const page = recordingPage;
    recordingPage = null;
    page?.recordingFailed();
  });
  return recorder;
}

function touchY(event) {
  const touch = event.touches?.[0] || event.changedTouches?.[0];
  return touch ? touch.clientY ?? touch.pageY : NaN;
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
    recordCancel: false,
    recordPressed: false,
    recordLeft: 20,
    liveText: "",
    autoSpeak: true,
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
    this.restoreHistory();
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
    this.abortWork();
    this.setData({
      busy: false, recording: false, recordCancel: false, recordPressed: false, liveText: "", playingId: 0, status: "", error: false,
      petPose: "idle", petLook: "", stageActive: false
    });
  },

  onUnload() {
    this.closed = true;
    this.visible = false;
    this.resetPetLook();
    this.abortWork();
    for (const filePath of this.clips.values()) this.deleteClip(filePath);
  },

  abortWork() {
    this.token++;
    this.task?.abort();
    this.task = null;
    this.recordHeld = false;
    clearTimeout(this.recordStartTimer);
    this.recordStartTimer = null;
    this.stopCountdown();
    this.stream?.cancel();
    this.stream = null;
    if (recordingPage === this) {
      try { recorder.stop(); } catch {}
      setTimeout(() => { if (recordingPage === this) recordingPage = null; }, 2500);
    }
    this.stopPlayback();
  },

  // ---------------------------------------------------------------------------
  // History & settings (kept in local storage so a conversation survives leaving the page)

  restoreHistory() {
    try {
      const autoSpeak = wx.getStorageSync(AUTO_SPEAK_KEY);
      const saved = wx.getStorageSync(HISTORY_KEY);
      const messages = Array.isArray(saved?.messages) ? saved.messages.slice(-MAX_MESSAGES) : [];
      this.dialogue = Array.isArray(saved?.dialogue) ? saved.dialogue.slice(-8) : [];
      this.lastId = messages.reduce((max, item) => Math.max(max, item.id || 0), 0);
      this.setData({
        autoSpeak: autoSpeak !== false,
        messages: messages.map(item => ({ ...item, audio: false })),
        lastMessage: messages.length ? "message-" + messages[messages.length - 1].id : ""
      });
    } catch {
      // Corrupt storage is ignored; the conversation simply starts fresh.
    }
  },

  saveHistory() {
    const messages = this.data.messages.map(({ id, kind, text, note }) => ({ id, kind, text, note }));
    wx.setStorage({ key: HISTORY_KEY, data: { messages, dialogue: this.dialogue }, fail() {} });
  },

  onAutoSpeakChange(event) {
    const autoSpeak = Boolean(event.detail.value);
    this.setData({ autoSpeak });
    wx.setStorage({ key: AUTO_SPEAK_KEY, data: autoSpeak, fail() {} });
  },

  onClearHistory() {
    if (this.data.busy || !this.data.messages.length) return;
    wx.showModal({
      title: "清空对话记录？",
      content: "柯基会忘掉之前聊过的内容。",
      confirmText: "清空",
      success: ({ confirm }) => {
        if (!confirm || this.closed || this.data.busy) return;
        this.stopPlayback();
        for (const filePath of this.clips.values()) this.deleteClip(filePath);
        this.clips.clear();
        this.dialogue = [];
        this.setData({ messages: [], lastMessage: "", status: "", error: false });
        wx.removeStorage({ key: HISTORY_KEY, fail() {} });
      }
    });
  },

  // ---------------------------------------------------------------------------
  // Pet stage glances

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

  // ---------------------------------------------------------------------------
  // Shared state helpers

  isCurrent(token) {
    return this.visible && token === this.token;
  },

  begin(status, petPose = "thinking") {
    this.stopPlayback();
    this.setData({ busy: true, status, error: false, petPose });
    return ++this.token;
  },

  idle(status = "") {
    if (!this.visible) return;
    this.setData({ busy: false, recording: false, recordCancel: false, recordPressed: false, liveText: "", status, error: false, petPose: "idle" });
  },

  fail(status) {
    if (!this.visible) return;
    this.stopPlayback();
    this.stopCountdown();
    if (this.petTouchId === null) this.resetPetLook();
    this.setData({ status, error: true, busy: false, recording: false, recordCancel: false, recordPressed: false, liveText: "", petPose: "idle" });
  },

  // Users see a gentle sentence; developers also see the underlying reason.
  friendlyNote(message, fallback) {
    return isDevBuild() && message ? `${fallback}（${message}）` : fallback;
  },

  addMessage(kind, text, note = "") {
    const id = ++this.lastId;
    const messages = [...this.data.messages, { id, kind, text, note, audio: false }];
    while (messages.length > MAX_MESSAGES) {
      const removed = messages.shift();
      const clip = this.clips.get(removed.id);
      if (clip) this.deleteClip(clip);
      this.clips.delete(removed.id);
    }
    this.setData({ messages, lastMessage: "message-" + id });
    this.saveHistory();
    return id;
  },

  updateMessage(id, patch) {
    this.setData({ messages: this.data.messages.map(item => item.id === id ? { ...item, ...patch } : item) });
  },

  deleteClip(filePath) {
    wx.getFileSystemManager().unlink({ filePath, fail() {} });
  },

  // ---------------------------------------------------------------------------
  // Hold-to-talk: press to record, release to send, slide up to cancel.

  async onRecordStart(event) {
    if (this.data.busy || this.recordHeld) return;
    if (!voiceGateway().url) return this.fail("请用微信扫描最新开发预览码，再试录音。");
    if (recordingPage) return this.fail("录音正在结束，请稍后再试。");
    this.recordHeld = true;
    this.recordStartY = touchY(event);
    this.recordCanceled = false;
    this.setData({ recordPressed: true, recordCancel: false });
    const token = this.begin("正在准备录音…", "idle");

    const access = await this.ensureMicrophone(token);
    if (!access.allowed || !this.isCurrent(token)) return;
    if (!this.recordHeld) {
      // Released before recording began: either the permission dialog interrupted the
      // press (start fresh on the next one) or it was just a quick tap.
      return access.prompted
        ? this.idle("可以录音了，按住按钮说话。")
        : this.fail("录音太短，按住多说一会儿吧。");
    }

    this.recordingToken = token;
    this.recordStartedAt = 0;
    this.recordReleasedAt = 0;
    this.lastFrameSeen = false;
    this.stream = voiceApi.openStream({
      onPartial: text => {
        if (this.isCurrent(token)) this.setData({ liveText: text });
      }
    });
    try {
      const manager = getRecorder();
      recordingPage = this;
      clearTimeout(this.recordStartTimer);
      this.recordStartTimer = setTimeout(() => {
        if (recordingPage === this && !this.recordStartedAt) {
          recordingPage = null;
          try { manager.stop(); } catch {}
          this.stream?.cancel();
          this.stream = null;
          if (this.isCurrent(token)) this.fail("录音启动超时，请再试一次。");
        }
      }, 5000);
      manager.start({
        duration: MAX_RECORD_MS,
        sampleRate: 16000,
        numberOfChannels: 1,
        encodeBitRate: voiceApi.RECORD_BITRATE,
        format: voiceApi.RECORD_FORMAT,
        frameSize: voiceApi.RECORD_FRAME_KB
      });
    } catch {
      clearTimeout(this.recordStartTimer);
      this.recordStartTimer = null;
      recordingPage = null;
      this.stream?.cancel();
      this.stream = null;
      this.fail("无法启动录音，请重试。");
    }
  },

  async ensureMicrophone(token) {
    const setting = await new Promise(resolve => wx.getSetting({
      success: ({ authSetting }) => resolve(authSetting["scope.record"]),
      fail: () => resolve(undefined)
    }));
    if (setting === true) {
      if (this.data.permissionDenied) this.setData({ permissionDenied: false });
      return { allowed: true, prompted: false };
    }
    if (setting === false) {
      if (this.isCurrent(token)) {
        this.setData({ permissionDenied: true });
        this.fail("请允许使用麦克风后再录音。");
      }
      return { allowed: false };
    }
    try {
      await new Promise((resolve, reject) => wx.authorize({ scope: "scope.record", success: resolve, fail: reject }));
      this.setData({ permissionDenied: false });
      return { allowed: true, prompted: true };
    } catch {
      if (this.isCurrent(token)) {
        this.setData({ permissionDenied: true });
        this.fail("请允许使用麦克风后再录音。");
      }
      return { allowed: false };
    }
  },

  onRecordMove(event) {
    if (!this.recordHeld) return;
    const y = touchY(event);
    const cancel = Number.isFinite(y) && Number.isFinite(this.recordStartY) && this.recordStartY - y > CANCEL_DISTANCE;
    if (cancel !== this.data.recordCancel) this.setData({ recordCancel: cancel });
  },

  onRecordEnd() {
    if (!this.recordHeld) return;
    this.recordHeld = false;
    this.recordReleasedAt = Date.now();
    this.recordCanceled = this.data.recordCancel;
    this.setData({ recordPressed: false });
    if (recordingPage === this && this.recordStartedAt) {
      recorder.stop();
      return;
    }
    // Released before onStart fired (a quick tap): give immediate feedback and let
    // recordingStarted() stop the recorder in the background if it eventually starts.
    if (recordingPage === this) {
      clearTimeout(this.recordStartTimer);
      this.recordStartTimer = setTimeout(() => {
        if (recordingPage === this) recordingPage = null;
      }, 3000);
      this.token++;
      this.stream?.cancel();
      this.stream = null;
      if (this.recordCanceled) this.idle("已取消这段录音。");
      else this.fail("录音太短，按住多说一会儿吧。");
    }
  },

  onRecordCancel() {
    if (!this.recordHeld) return;
    this.setData({ recordCancel: true });
    this.onRecordEnd();
  },

  recordingStarted() {
    clearTimeout(this.recordStartTimer);
    this.recordStartTimer = null;
    if (!this.isCurrent(this.recordingToken)) {
      recorder.stop();
      return;
    }
    this.recordStartedAt = Date.now();
    if (!this.recordHeld) {
      recorder.stop();
      return;
    }
    this.setData({ recording: true, petPose: "listening", status: "", liveText: "", recordLeft: MAX_RECORD_MS / 1000 });
    this.glanceAt(0, -1);
    this.startCountdown();
  },

  recordingFrame({ frameBuffer, isLastFrame }) {
    const stream = this.stream || this.closingStream;
    if (this.isCurrent(this.recordingToken)) stream?.sendFrame(frameBuffer);
    if (isLastFrame) {
      this.lastFrameSeen = true;
      this.lastFrameWaiter?.();
    }
  },

  startCountdown() {
    this.stopCountdown();
    this.countdown = setInterval(() => {
      const left = Math.max(0, Math.ceil((MAX_RECORD_MS - (Date.now() - this.recordStartedAt)) / 1000));
      if (left !== this.data.recordLeft) this.setData({ recordLeft: left });
    }, 250);
  },

  stopCountdown() {
    clearInterval(this.countdown);
    this.countdown = null;
  },

  recordingFailed() {
    clearTimeout(this.recordStartTimer);
    this.recordStartTimer = null;
    this.recordHeld = false;
    this.stream?.cancel();
    this.stream = null;
    if (this.isCurrent(this.recordingToken)) this.fail("无法录音，请检查麦克风权限后重试。");
  },

  async recordingStopped({ tempFilePath, duration }) {
    const token = this.recordingToken;
    const stream = this.stream;
    this.stream = null;
    this.recordHeld = false;
    this.stopCountdown();
    if (!this.isCurrent(token)) {
      stream?.cancel();
      return;
    }
    // Judge length by how long the finger was down after recording really began: some
    // recorders (DevTools) start slowly and report a duration for a quick tap.
    const held = this.recordStartedAt ? (this.recordReleasedAt || Date.now()) - this.recordStartedAt : 0;
    const length = typeof duration === "number" ? Math.min(duration, held) : held;
    if (this.recordCanceled || this.data.recordCancel) {
      stream?.cancel();
      return this.idle("已取消这段录音。");
    }
    if (!tempFilePath || length < MIN_RECORD_MS) {
      stream?.cancel();
      return this.fail("录音太短，按住多说一会儿吧。");
    }
    this.setData({ recording: false, recordCancel: false, petPose: "thinking", status: "正在转写录音…" });

    let text;
    this.closingStream = stream;
    try {
      text = await this.transcribe(stream, tempFilePath, length, token);
    } catch (error) {
      if (this.isCurrent(token)) this.fail(error.message);
      return;
    } finally {
      if (this.closingStream === stream) this.closingStream = null;
    }
    if (!this.isCurrent(token)) return;
    this.setData({ liveText: "" });
    if (!text) return this.fail("没听清刚才的话，请再说一次。");
    this.replyTo(text, token);
  },

  // Prefer the live stream; fall back to uploading the whole file if the stream never
  // carried audio or its connection broke.
  async transcribe(stream, tempFilePath, duration, token) {
    if (stream && !this.lastFrameSeen) {
      // The final recorder frame can trail onStop slightly; give it a moment to arrive.
      await new Promise(resolve => {
        this.lastFrameWaiter = resolve;
        setTimeout(resolve, 300);
      });
      this.lastFrameWaiter = null;
      if (!this.isCurrent(token)) throw new Error("");
    }
    if (stream && stream.frames > 0 && !stream.failed) {
      stream.stop();
      try {
        return await stream.result;
      } catch (error) {
        if (!error.transport || !this.isCurrent(token)) throw error;
        console.warn("实时转写不可用，改为整段上传", error.message);
      }
    } else {
      stream?.cancel();
    }
    return voiceApi.transcribeFile(tempFilePath, { duration, onTask: task => { this.task = task; } });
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

  // ---------------------------------------------------------------------------
  // Text, replies and speech

  onSendText() {
    const text = this.data.draft.trim();
    if (this.data.busy || !text) return;
    this.setData({ draft: "" });
    this.replyTo(text, this.begin("柯基正在想怎么回你…"));
  },

  async replyTo(text, token) {
    this.addMessage("user", text);
    const speak = this.data.autoSpeak;
    this.setData({ status: speak ? "柯基正在想怎么回你…" : "柯基正在打字…", petPose: "thinking" });
    let result = null;
    let reply;
    let note = "";
    try {
      result = await voiceApi.chat({
        text,
        history: this.dialogue,
        speak,
        onTask: task => { this.task = task; }
      });
      if (!this.isCurrent(token)) return;
      reply = result.text;
    } catch (error) {
      if (!this.isCurrent(token)) return;
      reply = corgiReply(text);
      note = this.friendlyNote(error.message, "柯基有点迷糊，先用心里话回你。");
    }
    this.dialogue.push({ role: "user", content: text }, { role: "assistant", content: reply });
    this.dialogue = this.dialogue.slice(-8);
    const id = this.addMessage("corgi", reply, note);

    if (result?.audio) return this.saveAndPlay(id, result.audio, token);
    if (speak && !result) return this.generateSpeech(id, reply, token);
    if (result?.audioError) {
      this.updateMessage(id, { note: this.friendlyNote(result.audioError, "这句没能念出来，可以点「生成语音」再试。") });
      this.saveHistory();
    }
    this.idle();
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
    this.setData({ status: "正在生成语音…", petPose: "thinking" });
    try {
      const audio = await voiceApi.synthesize(text, { onTask: task => { this.task = task; } });
      if (!this.isCurrent(token)) return;
      await this.saveAndPlay(id, audio, token);
    } catch (error) {
      if (this.isCurrent(token)) this.fail(error.message);
    }
  },

  async saveAndPlay(id, audio, token) {
    const filePath = wx.env.USER_DATA_PATH + "/corgi-voice-" + Date.now() + "-" + (++nextClip) + ".mp3";
    try {
      await new Promise((resolve, reject) => wx.getFileSystemManager().writeFile({
        filePath, data: audio, success: resolve,
        fail: () => reject(new Error("无法保存播放文件，请重试。"))
      }));
    } catch (error) {
      if (this.isCurrent(token)) this.fail(error.message);
      return;
    }
    if (!this.isCurrent(token) || !this.data.messages.some(item => item.id === id)) {
      this.deleteClip(filePath);
      return;
    }
    const previous = this.clips.get(id);
    if (previous) this.deleteClip(previous);
    this.clips.set(id, filePath);
    this.updateMessage(id, { audio: true });
    this.setData({ busy: false, status: "" });
    this.playClip(id, filePath);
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
  }
});
