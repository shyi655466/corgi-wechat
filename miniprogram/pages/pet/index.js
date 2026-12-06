const { createPetGame } = require("../../utils/pet-game");

function createSurface(width, height) {
  if (!wx.createOffscreenCanvas) return null;
  try {
    const surface = wx.createOffscreenCanvas({ type: "2d", width, height });
    surface.width = width;
    surface.height = height;
    return surface;
  } catch {
    return null;
  }
}

function pointer(touch) {
  return {
    pointerId: touch.identifier ?? 0,
    x: touch.clientX ?? touch.pageX ?? touch.x,
    y: touch.clientY ?? touch.pageY ?? touch.y
  };
}

Page({
  data: {
    ready: false,
    grabX: 0,
    grabY: 0,
    grabLabel: "向上拖被角盖被子",
    dragging: false,
    hint: true,
    resetRight: 94,
    resetTop: 8,
    reply: "正在铺开被窝…",
    hideReply: false
  },

  onShow() {
    this.visible = true;
    this.game?.resume();
  },

  onReady() {
    this.measureStage();
  },

  onResize() {
    this.measureStage();
  },

  onHide() {
    this.visible = false;
    this.game?.pause();
  },

  onUnload() {
    this.closed = true;
    this.game?.dispose();
  },

  measureStage() {
    this.createSelectorQuery().select("#stage").fields({ node: true, size: true }).exec(([stage]) => {
      if (this.closed) return;
      if (!stage?.node || !stage.width || !stage.height) {
        this.setData({ reply: "画布加载失败，请重新打开小程序。", hideReply: false });
        return;
      }
      const info = wx.getWindowInfo();
      const menu = wx.getMenuButtonBoundingClientRect();
      const controls = {
        resetRight: menu.left > 0 ? info.windowWidth - menu.left + 8 : 94,
        resetTop: menu.top > 0 ? menu.top : (info.statusBarHeight || 0) + 4,
        safeBottom: Math.max(0, info.screenHeight - (info.safeArea?.bottom ?? info.screenHeight))
      };
      this.setData({ resetRight: controls.resetRight, resetTop: controls.resetTop });
      if (!this.game) {
        try {
          this.game = createPetGame({
            canvas: stage.node,
            createSurface,
            pixelRatio: info.pixelRatio,
            onVoice: () => this.onVoice(),
            onView: view => {
              if (!this.closed) this.setData(view);
            }
          });
        } catch (error) {
          console.error(error);
          this.setData({ reply: "画布初始化失败，请重新打开小程序。", hideReply: false });
          return;
        }
      }
      this.game.resize(stage.width, stage.height, controls);
      if (this.visible) this.game.resume();
    });
  },

  onStageStart(event) {
    const changed = event.changedTouches || [];
    changed.forEach(touch => this.game?.touchStart(pointer(touch), false));
  },

  onGrabStart(event) {
    const changed = event.changedTouches || [];
    changed.forEach(touch => this.game?.touchStart(pointer(touch), true));
  },

  onTouchMove(event) {
    const changed = event.changedTouches || [];
    changed.forEach(touch => this.game?.touchMove(pointer(touch)));
  },

  onTouchEnd(event) {
    const changed = event.changedTouches || [];
    changed.forEach(touch => this.game?.touchEnd(pointer(touch), false));
  },

  onTouchCancel(event) {
    const changed = event.changedTouches || [];
    if (changed.length === 0) this.game?.cancelTouch();
    else changed.forEach(touch => this.game?.touchEnd(pointer(touch), true));
  },

  onReset() {
    this.game?.reset();
  },

  onVoicePress() {
    this.game?.glanceAtControl("voice");
  },

  onVoice() {
    if (this.voiceOpening) return;
    this.voiceOpening = true;
    wx.navigateTo({
      url: "/pages/voice/index",
      complete: () => { this.voiceOpening = false; }
    });
  }
});
