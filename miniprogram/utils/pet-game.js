"use strict";

const { drawPetHud, resetBounds, voiceBounds } = require("./pet-hud");
const { createEyeTexture } = require("./pet-eyes");
const { getSheetPath, sheetCount } = require("./pet-sheets");

// Canvas choreography ported from the final starry HTML edition.
function createPetGame({ canvas, createSurface, onView, onVoice, pixelRatio, lessMotion }) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D unavailable");
  const reducedMotion = { matches: Boolean(lessMotion) };
  const clock = () => Date.now();

  const SPRITES = {
    rest:     { sheet: 1, sx: 94,  sy: 34,  sw: 445, sh: 643, scale: 0.695, ax: 0.480, ay: 1.00, nu: 0.489, nv: 0.434 },
    alert:    { sheet: 1, sx: 718, sy: 18,  sw: 431, sh: 659, scale: 0.695, ax: 0.482, ay: 1.00, nu: 0.473, nv: 0.395 },
    rollPrep: { sheet: 3, sx: 0,   sy: 0,   sw: 534, sh: 640, scale: 0.640, ax: 0.514, ay: 1.00, nu: 0.388, nv: 0.365 },
    // Grounded mattress-contact bottom anchors (ay=0.92) keep the Corgi's back glued to the duvet!
    rollIn:   { sheet: 2, sx: 58,  sy: 76,  sw: 741, sh: 689, scale: 0.486, ax: 355.355 / 741, ay: 0.92, nu: 0.353, nv: 0.441 },
    rollSide: { sheet: 2, sx: 832, sy: 194, sw: 905, sh: 571, scale: 0.466, ax: 0.500, ay: 0.92, nu: 0.308, nv: 0.477 },
    rollMid:  { sheet: 3, sx: 558, sy: 66,  sw: 620, sh: 574, scale: 0.655, ax: 0.478, ay: 0.92, nu: 0.395, nv: 0.365 },
    belly:    { sheet: 1, sx: 32,  sy: 712, sw: 573, sh: 521, scale: 0.715, ax: 279.84 / 573, ay: 0.92, nu: 0.338, nv: 0.318 },
    quilt:    { sheet: 1, sx: 612, sy: 810, sw: 633, sh: 389 }
  };

  // =========================================================================
  // 2. Math & Velocity-Preserving Spring Physics Engine
  // =========================================================================
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (e0, e1, x) => {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };

  class Spring {
    constructor(value = 0, stiffness = 180, damping = 20) {
      this.x = value;
      this.v = 0;
      this.target = value;
      this.stiffness = stiffness;
      this.damping = damping;
    }
    set(target, stiffness, damping) {
      this.target = target;
      if (stiffness !== undefined) this.stiffness = stiffness;
      if (damping !== undefined) this.damping = damping;
    }
    snap(value) {
      this.x = value;
      this.target = value;
      this.v = 0;
    }
    impulse(dv) {
      this.v += dv;
    }
    step(dt) {
      const f = (this.target - this.x) * this.stiffness - this.v * this.damping;
      this.v += f * dt;
      this.x += this.v * dt;
      return this.x;
    }
  }

  // =========================================================================
  // 3. Cozy Interactive Night-Sky Atmosphere (Moon, Stars, Fireflies, Meteors)
  // =========================================================================
  const nightSky = {
    time: 0,
    moonX: 112,
    moonY: 116,
    moonPulse: 0,
    moonRipples: [],
    nextMeteorIn: 4.5,
    meteors: [],
    stars: Array.from({ length: 54 }, (_, i) => ({
      u: ((i * 0.6180339887) % 1),
      v: 0.04 + ((i * 0.37123) % 0.56),
      r: 0.75 + (i % 4) * 0.45,
      twinkleSpeed: 1.1 + (i % 7) * 0.32,
      phase: i * 1.37,
      tint: i % 5 === 0 ? "#ffe7ba" : (i % 4 === 0 ? "#d2dcff" : "#f7f3ff")
    })),
    fireflies: Array.from({ length: 13 }, (_, i) => ({
      baseU: 0.08 + ((i * 0.193 + 0.05) % 0.84),
      baseV: 0.16 + ((i * 0.271 + 0.04) % 0.48),
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      r: 1.9 + (i % 3) * 0.95,
      speedX: 0.32 + (i % 5) * 0.11,
      speedY: 0.41 + (i % 4) * 0.13,
      ampX: 28 + (i % 4) * 14,
      ampY: 18 + (i % 3) * 10,
      phase: i * 1.9,
      glowSpeed: 1.4 + (i % 5) * 0.35
    })),
    clouds: [
      { u: 0.22, v: 0.24, rx: 190, ry: 46, speed: 0.0045, alpha: 0.11 },
      { u: 0.74, v: 0.18, rx: 230, ry: 54, speed: 0.0032, alpha: 0.09 },
      { u: 0.50, v: 0.36, rx: 260, ry: 62, speed: 0.0024, alpha: 0.07 }
    ]
  };

  function launchMeteor(fromMoon = false) {
    if (reducedMotion.matches) return;
    const startX = fromMoon
      ? view.ox + (nightSky.moonX + 34) * view.scale
      : view.w * (0.14 + Math.random() * 0.58);
    const startY = fromMoon
      ? view.oy + (nightSky.moonY - 8) * view.scale
      : view.h * (0.06 + Math.random() * 0.22);
    const angle = 0.28 + Math.random() * 0.22;
    const speed = 460 + Math.random() * 220;
    nightSky.meteors.push({
      x: startX,
      y: startY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      len: 75 + Math.random() * 55,
      age: 0,
      life: 0.72 + Math.random() * 0.34
    });
  }

  function triggerMoonChime() {
    nightSky.moonPulse = 1;
    nightSky.moonRipples.push({ age: 0, life: 1.35 });
    launchMeteor(true);
    const mPos = { x: nightSky.moonX, y: nightSky.moonY };
    for (let k = 0; k < 4; k++) {
      spawnParticle("sparkle", mPos.x + (k - 1.5) * 16, mPos.y + (Math.random() - 0.5) * 20, (k - 1.5) * 20, -24);
    }
    say("点亮小月亮，划过一颗许愿流星～", 2800);
  }

  // =========================================================================
  // 4. DOM Elements, Images & Responsive Stage Transform (600 x 700)
  // =========================================================================
  const images = {};
  const loadedSheets = new Set();
  const STAGE_W = 600;
  const STAGE_H = 700;
  let view = { w: 600, h: 700, scale: 1, ox: 0, oy: 0, dpr: 1 };
  let controls = { resetRight: 94, resetTop: 8, safeBottom: 0 };

  const MORPH_DPR = 1.5;
  const morphWidth = Math.round(STAGE_W * MORPH_DPR);
  const morphHeight = Math.round(STAGE_H * MORPH_DPR);
  const morphBufA = createSurface(morphWidth, morphHeight);
  const morphBufB = createSurface(morphWidth, morphHeight);
  const morphCtxA = morphBufA?.getContext("2d");
  const morphCtxB = morphBufB?.getContext("2d");

  const lastUi = { hint: true };
  let replyFadeAt = null;
  function publishUi(update) {
    const changed = {};
    for (const [key, value] of Object.entries(update)) {
      if (lastUi[key] !== value) {
        lastUi[key] = value;
        changed[key] = value;
      }
    }
    if (changed.hideReply !== undefined) replyFadeAt = changed.hideReply ? clock() : null;
    if (Object.keys(changed).length) onView(changed);
  }

  function resize(width, height, nextControls = controls) {
    if (!(width > 0 && height > 0)) return;
    controls = nextControls;
    const dpr = Math.min(pixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    const portrait = smoothstep(1.38, 2.16, height / width);
    const scale = Math.min((width / STAGE_W) * (1.02 + portrait * 0.20), height / STAGE_H);
    view = {
      w: width,
      h: height,
      scale,
      ox: (width - STAGE_W * scale) * 0.5,
      oy: height - STAGE_H * scale * 0.96 - height * portrait * 0.085,
      dpr
    };
  }

  const stageToScreen = (sx, sy) => ({ x: view.ox + sx * view.scale, y: view.oy + sy * view.scale });
  const screenToStage = (x, y) => ({ x: (x - view.ox) / view.scale, y: (y - view.oy) / view.scale });

  let sayTimer;
  function say(line, holdMs = 4200) {
    clearTimeout(sayTimer);
    publishUi({ reply: line, hideReply: false });
    if (holdMs > 0) {
      sayTimer = setTimeout(() => publishUi({ hideReply: true }), holdMs);
    }
  }

  // =========================================================================
  // 5. Unified State Machine & Continuous Spring Rig
  //    Solves ALL 5 original continuity defects:
  //    (1) Zero plus-lighter ghosting -> crisp velocity-matched cuts
  //    (2) Exact pixel-locked baseline between rest & alert
  //    (3) Complete state routing (belly -> covered/rest ALWAYS rolls back!)
  //    (4) Zero z-index pop on quilt drag or roll-over
  //    (5) Real-time soft-body head/belly squish + curved unstretched quilt!
  // =========================================================================
  const state = {
    pose: "rest",        // "rest" | "alert" | "lean" | "belly" | "covered"
    covered: false,
    lastInteractAt: clock(),
    breathPhase: 0,
    zzzTimer: 0,
    // Biomechanical gravity-driven 6-frame roll state (0 upright <-> 1 settled belly-up)
    rollProgress: 0,
    rollTarget: 0,
    rollVel: 0,
    rollLanded: false,
    pendingAlertOnRise: false, // perks ears cleanly right as reverse roll finishes sitting up!
    landWobble: 0,       // plush post-impact tummy/paw inertia jiggle
    // Hover & rubbing state
    pointerX: 300,
    pointerY: 280,
    pointerActive: false,
    rubbingPart: null,   // "head" | "belly" | null
    rubEnergy: 0,
    rubVelX: 0,
    rubAccum: 0,
    wigglePhase: 0,
    // Quilt dragging
    draggingQuilt: false,
    dragStartY: 0,
    dragStartX: 0,
    dragInitialLift: 0,
    dragLift: 0,
    // Live synced hitboxes & sherpa grab corner
    headHit: { x: 300, y: 260, rx: 112, ry: 118 },
    noseHit: { x: 300, y: 270, rx: 26, ry: 22 },
    earLHit: { x: 230, y: 185, rx: 46, ry: 50 },
    earRHit: { x: 380, y: 205, rx: 48, ry: 42 },
    bellyHit: { x: 300, y: 465, rx: 165, ry: 125 },
    grabX: 486,
    grabY: 432,
    // Combo 1 special micro-actions (all 100% interruptible!)
    sneezeTimer: -1,     // >=0 runs 0..0.84s Boop & Sneeze sequence
    sneezePuffed: false,
    sneezeShakeX: 0,     // direct zero-lag smooth head-shake offset
    sneezeShakeRot: 0,
    peekTimer: -1,       // >=0 runs 0..2.28s Under-Blanket Peekaboo sequence
    peekChirped: false,
    stretchTimer: -1,    // >=0 runs 0..1.22s Wake-up Big Stretch + Fur Shake
    stretchShook: false,
    stretchShakeX: 0,
    stretchShakeRot: 0,
    earPullSide: 0,      // -1 left ear held, +1 right ear held, 0 none
    earPullAmt: 0,
    earPullX: 0,
    earBlushTimer: 0,    // keeps cozy blush lingering briefly after ear bounce!
    sneezeReturnAlert: 0 // restores previous rest/alert expression cleanly after sneeze!
  };

  // Springs preserve momentum on rapid taps & mid-motion interruptions!
  const rig = {
    alertMix: new Spring(0, 260, 24),     // 0 rest <-> 1 alert (tight baseline match!)
    lean: new Spring(0, 145, 16),         // 0 normal -> 1 leaning closer
    tuck: new Spring(0, 125, 16),         // 0 uncovered -> 1 tucked in quilt
    rollT: new Spring(0, 90, 14),         // kept synced to biomechanical rollProgress
    rollImpact: new Spring(0, 175, 12),   // cushioned heavy plush landing bounce!
    hopY: new Spring(0, 150, 16),
    squashX: new Spring(1, 210, 16),
    squashY: new Spring(1, 210, 16),
    headSwayX: new Spring(0, 145, 15),    // soft-body upper-head lateral sway (rub/cursor)
    followX: new Spring(0, 168, 19),
    followY: new Spring(0, 168, 19),
    gazeX: new Spring(0, 430, 35),
    gazeY: new Spring(0, 430, 35),
    headSquish: new Spring(0, 190, 16),   // soft-body vertical head squish on petting
    earBendL: new Spring(0, 210, 11.2),   // continuous smooth left-ear bounce (zero crack!)
    earBendR: new Spring(0, 210, 11.2),   // continuous smooth right-ear bounce (zero crack!)
    peekLiftY: new Spring(0, 130, 14.5),  // smooth upward peek over blanket rim during Peekaboo!
    tilt: new Spring(0, 150, 15),         // gentle extra tilt
    blush: new Spring(0, 95, 16),         // warm photorealistic multiply cheek blush
    eyeGlint: new Spring(0, 140, 14),     // subtle curious eye-shine pulse on Tap 1
    // Quilt cloth springs (right corner leads, left side follows organically)
    quiltRight: new Spring(0, 175, 18),
    quiltLeft: new Spring(0, 118, 15),
    quiltPullX: new Spring(0, 155, 16),
    quiltDip: new Spring(0, 120, 10.5),   // bouncy plush duvet indentation under Corgi weight!
    quiltDipX: new Spring(295, 110, 15),  // tracks Corgi center of mass during roll!
    quiltBumpH: new Spring(0, 95, 13.5),  // silky broad under-blanket wriggle mound
    quiltBumpX: new Spring(300, 85, 13.0) // smooth traveling center of mound
  };

  // Subtle cozy floating particles (hearts / sparkles / sleepy Zzz)
  const particles = [];
  function spawnParticle(type, x, y, vx = 0, vy = -34) {
    if (reducedMotion.matches) return;
    particles.push({
      type,
      x,
      y,
      vx: vx + (Math.random() - 0.5) * 24,
      vy: vy - Math.random() * 14,
      age: 0,
      life: type === "zzz" ? 2.2 : (type === "puff" ? 0.65 + Math.random() * 0.25 : 1.15 + Math.random() * 0.4),
      size: type === "heart" ? 8.5 + Math.random() * 5 : (type === "zzz" ? 13 + Math.random() * 4 : (type === "puff" ? 7 + Math.random() * 6 : 5 + Math.random() * 3.5)),
      rot: (Math.random() - 0.5) * 0.4,
      wobble: Math.random() * Math.PI * 2
    });
  }

  function clearSpecialActions() {
    state.sneezeTimer = -1;
    state.sneezePuffed = false;
    state.sneezeShakeX = 0;
    state.sneezeShakeRot = 0;
    state.peekTimer = -1;
    state.peekChirped = false;
    state.stretchTimer = -1;
    state.stretchShook = false;
    state.stretchShakeX = 0;
    state.stretchShakeRot = 0;
    rig.quiltBumpH.set(0, 95, 14);
    rig.peekLiftY.set(0, 130, 15);
  }

  // Action #1: Boop the Nose -> Cute Recoil + Crisp Sneeze Shake (Zero Double-Ear / Zero Clipping!)
  function triggerNoseBoop() {
    publishUi({ hint: false });
    clearSpecialActions();
    state.lastInteractAt = clock();
    state.sneezeReturnAlert = state.pose === "alert" ? 1 : 0;
    state.sneezeTimer = 0;
    state.sneezePuffed = false;
    // Keep current sprite clean during wind-up; crisp swap happens right at sneeze peak!
    rig.squashX.impulse(-0.65);
    rig.squashY.impulse(0.85);
    rig.hopY.impulse(-24);
    rig.headSquish.impulse(-0.9);
    say("咦？戳黑鼻头痒痒的……");
  }

  // Action #2: Single-Ear Bounce & Cozy Nuzzle!
  function triggerEarNuzzle(side) {
    // side: -1 left ear, +1 right ear
    publishUi({ hint: false });
    clearSpecialActions();
    state.lastInteractAt = clock();
    // Soften into warm smiling face & lean warmly toward the scratched ear!
    rig.alertMix.set(0, 175, 19);
    state.earBlushTimer = 1.15;
    rig.blush.set(0.85, 95, 15);
    if (side < 0) {
      rig.earBendL.impulse(7.8);
      rig.tilt.impulse(-2.0);
      rig.headSwayX.impulse(-82);
      spawnParticle("heart", state.earLHit.x - 10, state.earLHit.y - 16);
      say("左耳软绵绵地弹了一下，脑袋往你手心靠过来啦～");
    } else {
      rig.earBendR.impulse(7.8);
      rig.tilt.impulse(2.0);
      rig.headSwayX.impulse(82);
      spawnParticle("heart", state.earRHit.x + 10, state.earRHit.y - 16);
      say("右耳根最舒服，它笑着往你手边贴贴～");
    }
  }

  // Action #6: Under-Blanket Wriggle & Peekaboo!
  function triggerPeekaboo() {
    publishUi({ hint: false });
    clearSpecialActions();
    state.lastInteractAt = clock();
    state.peekTimer = 0;
    state.peekChirped = false;
    say("被窝底下动了一下……它在干嘛呢？", 2400);
  }

  // Action #8: Wake-Up Big Stretch + Fluffy Fur Shake!
  function triggerWakeStretch(fromWhistle = false) {
    publishUi({ hint: false });
    clearSpecialActions();
    state.lastInteractAt = clock();
    state.stretchTimer = 0;
    state.stretchShook = false;
    if (fromWhistle) {
      say("听到你叫它啦！伸个大懒腰马上精神～");
    } else {
      say("伸了个大懒腰，甩甩毛精神抖擞看你啦！");
    }
  }

  function setPose(nextPose, opts = {}) {
    const prevPose = state.pose;
    state.pose = nextPose;
    state.pendingAlertOnRise = false;
    clearSpecialActions();
    if (!opts.silent) state.lastInteractAt = clock();

    if (nextPose === "covered") {
      state.covered = true;
      // COMPLETE STATE ROUTE: if coming from belly, roll back cleanly first!
      state.rollTarget = 0;
      rig.alertMix.set(0, 160, 18);
      rig.lean.set(0, 140, 16);
      rig.blush.set(0, 100, 16);
      rig.eyeGlint.set(0, 140, 16);
      rig.tuck.set(1, 108, 16);
      rig.quiltRight.set(1, 158, 17);
      rig.quiltLeft.set(1, 112, 15);
      rig.quiltPullX.set(0);
      publishUi({ grabLabel: "向下拖被角掀开被子" });
      if (!opts.quiet) say("被子盖好啦，点点耳朵叫醒它。");
    } else {
      state.covered = false;
      rig.tuck.set(0, 125, 16);
      rig.quiltRight.set(0, 158, 17);
      rig.quiltLeft.set(0, 112, 15);
      rig.quiltPullX.set(0);
      publishUi({ grabLabel: "向上拖被角盖被子" });

      if (nextPose === "rest") {
        state.rollTarget = 0;
        rig.alertMix.set(0, 170, 19);
        rig.lean.set(0, 130, 16);
        rig.blush.set(0, 90, 16);
        rig.eyeGlint.set(0, 120, 16);
        if (!opts.quiet) say("它探出头，等你摸一摸。");
      } else if (nextPose === "alert") {
        // Scheme 1 Tap 1: Curious & Perky (-6.6° playful head tilt + bright eye glint)
        const risingFromBelly = prevPose === "belly" || state.rollProgress > 0.35;
        state.rollTarget = 0;
        state.pendingAlertOnRise = risingFromBelly;
        if (risingFromBelly) {
          // Wait until reverse roll pushes up through rollPrep -> rest before popping ears into alert!
          rig.alertMix.set(0, 180, 18);
          rig.lean.set(0, 140, 16);
          rig.blush.set(0.18, 95, 16);
          rig.eyeGlint.set(0, 120, 16);
          // Energetic little kick-off impulse to initiate smooth reverse roll!
          state.rollVel = Math.min(state.rollVel, -0.55);
          if (!opts.quiet) say("它收起爪子撑一撑，咕噜翻回坐姿啦～");
        } else {
          rig.alertMix.set(1, 290, 23);
          rig.lean.set(0.14, 160, 16);
          rig.blush.set(0.12, 95, 16);
          rig.eyeGlint.snap(1);
          rig.eyeGlint.set(0, 48, 12);
          rig.hopY.impulse(-76);
          rig.squashY.impulse(1.38);
          rig.squashX.impulse(-0.92);
          rig.tilt.impulse(-1.45);
          if (prevPose === "covered") {
            if (!reducedMotion.matches) {
              triggerWakeStretch(false);
            } else if (!opts.quiet) {
              say("咦？耳朵竖起来歪头看你啦，再摸一下。");
            }
          } else {
            if (!opts.quiet) say("咦？耳朵竖起来歪头看你啦，再摸一下。");
          }
        }
      } else if (nextPose === "lean") {
        // Scheme 1 Tap 2: Shy Warm Smile Nuzzle
        state.rollTarget = 0;
        rig.alertMix.set(0, 150, 18);
        rig.lean.set(1, 138, 14.5);
        rig.blush.set(1, 88, 15);
        rig.eyeGlint.set(0, 120, 16);
        rig.tilt.impulse(1.65);
        rig.headSquish.impulse(1.9);
        rig.squashX.impulse(0.95);
        rig.squashY.impulse(-0.85);
        spawnParticle("heart", state.headHit.x + 56, state.headHit.y - 68);
        if (!opts.quiet) say("它害羞地歪头笑起来，凑近蹭你手心啦～");
      } else if (nextPose === "belly") {
        // Grounded biomechanical roll-over: crouches weight into bed first, then rolls over!
        state.rollTarget = 1;
        state.rollLanded = false;
        rig.alertMix.set(0, 190, 20);
        rig.lean.set(0, 130, 16);
        rig.blush.set(0, 110, 16);
        rig.eyeGlint.set(0, 140, 16);
        // Subtle weight-drop anticipation instead of floating jump!
        rig.squashX.impulse(0.7);
        rig.squashY.impulse(-0.85);
        spawnParticle("heart", 265, 295);
        spawnParticle("sparkle", 345, 315);
        if (!opts.quiet) say("它咕噜翻了个身把肚皮露给你！可以来回挠肚皮哦。");
      }
    }

    if (reducedMotion.matches) {
      if (state.pendingAlertOnRise) {
        state.pendingAlertOnRise = false;
        rig.alertMix.set(1, 290, 23);
        rig.lean.set(0.14, 160, 16);
      }
      state.rollProgress = state.rollTarget;
      state.rollVel = 0;
      rig.rollT.snap(state.rollTarget);
      rig.alertMix.snap(rig.alertMix.target);
      rig.lean.snap(rig.lean.target);
      rig.tuck.snap(rig.tuck.target);
      rig.quiltRight.snap(rig.quiltRight.target);
      rig.quiltLeft.snap(rig.quiltLeft.target);
    }
  }

  function handleHeadTap(x, y) {
    publishUi({ hint: false });
    rig.headSquish.impulse(3.2);
    rig.squashX.impulse(1.1);
    rig.squashY.impulse(-1.25);
    spawnParticle("sparkle", x, y - 14);

    if (state.covered) setPose("alert");
    else if (state.pose === "rest") setPose("alert");
    else if (state.pose === "alert") setPose("lean");
    else if (state.pose === "lean") setPose("belly");
    else if (state.pose === "belly") setPose("alert");
  }

  // =========================================================================
  // 6. Quilt Cloth Curve Geometry (Column-Based Drape — Zero Stripe Stretch!)
  // =========================================================================
  const QUILT_BASE_TOP = 392;
  const QUILT_TRAVEL = 128;
  const QUILT_DRAW_WIDTH = 690;
  const QUILT_COLUMNS = 72;
  const QUILT_SPLIT = 0.48;
  const QUILT_END = 0.91;
  let quiltAlphaTop;

  function measureQuiltTop(image) {
    const { sx, sy, sw, sh } = SPRITES.quilt;
    const sample = createSurface(sw, sh);
    const sampleCtx = sample?.getContext("2d");
    if (!sampleCtx) return;
    sampleCtx.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh);
    const { data } = sampleCtx.getImageData(0, 0, sw, sh);
    const firstRows = new Uint16Array(sw);
    for (let x = 0; x < sw; x++) {
      let y = 0;
      while (y < sh && data[(y * sw + x) * 4 + 3] < 64) y++;
      firstRows[x] = y;
    }
    return firstRows;
  }

  function quiltBreath() {
    return Math.sin(state.breathPhase) * (2.2 + rig.tuck.x * 2.4);
  }

  // Returns how many stage pixels the blanket lifts UP (positive = higher up) at x
  function getQuiltLiftAt(x, rightLift, leftLift, dipAmount, breathHeave, pullX) {
    // Wide C1-smooth span across blanket width [-40 .. 640]
    const u = clamp((x + 20) / 640, 0, 1);
    const sU = u * u * (3 - 2 * u);
    const localLift = lerp(leftLift, rightLift, sU);

    // Subtle pillowy swell over the center when lifted
    const bell = Math.pow(Math.sin(u * Math.PI), 2);
    const cornerDelta = rightLift - leftLift;
    const cornerFlare = Math.pow(sU, 2.2) * cornerDelta * 26;

    // Real soft weight depression right beneath the rolling/landed Corgi's shifting center of mass!
    const dx = (x - rig.quiltDipX.x) / 142;
    const weightDip = dipAmount * 26 * Math.exp(-dx * dx);

    // Broad, silky under-blanket wriggle mound for Peekaboo!
    // Smoothly windowed away from outer edges & sherpa corner (u > 0.72) so the
    // folded sherpa corner stays calm and the knitted fabric ripples organically!
    const bdx = (x - rig.quiltBumpX.x) / 138;
    const cornerCalmMask = (1 - smoothstep(0.62, 0.86, u)) * smoothstep(0.06, 0.24, u);
    const peekBump = rig.quiltBumpH.x * Math.exp(-bdx * bdx) * cornerCalmMask;

    // Slight lift when corner is tugged sideways
    const tugLift = Math.abs(pullX) * 0.08 * sU * sU;

    return localLift * QUILT_TRAVEL + cornerFlare + bell * (localLift * 14 + breathHeave) - weightDip + peekBump + tugLift;
  }

  function getQuiltVisualTopY(x) {
    const { sw, sh } = SPRITES.quilt;
    const pullX = rig.quiltPullX.x;
    const startX = (STAGE_W - QUILT_DRAW_WIDTH) * 0.5 + pullX * 0.28;
    const u = (x - startX) / QUILT_DRAW_WIDTH;
    if (u < 0 || u >= 1) return Infinity;
    const columnWidth = QUILT_DRAW_WIDTH / QUILT_COLUMNS;
    const columnCenter = startX + (Math.floor(u * QUILT_COLUMNS) + 0.5) * columnWidth;
    const lift = getQuiltLiftAt(columnCenter, rig.quiltRight.x, rig.quiltLeft.x, rig.quiltDip.x, quiltBreath(), pullX);
    const scale = QUILT_DRAW_WIDTH / sw;
    const firstRow = quiltAlphaTop?.[Math.floor(u * sw)] ?? ((u - 0.5) * 2) ** 2 * 52 / scale;
    const topY = QUILT_BASE_TOP - lift;
    const split = sh * QUILT_SPLIT;
    if (firstRow <= split) return topY + firstRow * scale;
    if (firstRow >= sh * QUILT_END) return Infinity;
    const joinY = topY + split * scale;
    const bottomStage = (view.h - view.oy) / view.scale + 48;
    const sourceHeight = sh * (QUILT_END - QUILT_SPLIT);
    return joinY + (firstRow - split) * Math.max(1, (bottomStage - joinY) / sourceHeight);
  }

  // =========================================================================
  // 7. Pointer Interaction: Tap + Real Soft-Body Rubbing + Blanket Dragging
  // =========================================================================
  function hitEllipse(px, py, h) {
    const dx = (px - h.x) / h.rx;
    const dy = (py - h.y) / h.ry;
    return dx * dx + dy * dy <= 1;
  }

  function isOnQuiltRim(px, py) {
    const topY = getQuiltVisualTopY(px);
    return py >= topY - 18 && py <= topY + 95 && px >= 10 && px <= 590;
  }

  function isOnHead(px, py) {
    return hitEllipse(px, py, state.headHit)
      || (state.covered && (hitEllipse(px, py, state.earLHit) || hitEllipse(px, py, state.earRHit)));
  }

  const quiltDragSprings = [rig.alertMix, rig.lean, rig.tuck, rig.quiltRight, rig.quiltLeft, rig.quiltPullX];
  let quiltDragStart;
  let quiltDragStartRollTarget = 0;
  let gesture = null;
  let activePointer = null;
  let lastBgTapAt = null;
  let lookUntil = 0;

  function glanceAtControl(kind) {
    if (!lastUi.ready || activePointer) return;
    const bounds = kind === "voice" ? voiceBounds : resetBounds;
    const button = bounds(view.w, controls);
    const point = screenToStage(button.x + button.width / 2, button.y + button.height / 2);
    state.pointerX = point.x;
    state.pointerY = point.y;
    lookUntil = clock() + 460;
  }

  function beginQuiltDrag(sx, sy) {
    quiltDragStart = quiltDragSprings.map(spring => [spring, spring.target, spring.stiffness, spring.damping]);
    quiltDragStartRollTarget = state.rollTarget;
    publishUi({ dragging: true });
    publishUi({ hint: false });
    state.draggingQuilt = true;
    state.dragStartY = sy;
    state.dragStartX = sx;
    state.dragInitialLift = rig.quiltRight.x;
    state.dragLift = rig.quiltRight.x;
    state.lastInteractAt = clock();

    // Let the roll follow the drag while keeping the starting pose available for cancellation.
    if (state.pose === "belly" || state.rollProgress > 0.25) {
      state.rollTarget = 0;
      rig.alertMix.set(0, 160, 18);
      rig.lean.set(0, 140, 16);
    }
  }

  function moveQuiltDrag(sx, sy) {
    const deltaLift = (state.dragStartY - sy) / QUILT_TRAVEL;
    const nextLift = clamp(state.dragInitialLift + deltaLift, 0, 1.06);
    state.dragLift = nextLift;

    const pullX = clamp((sx - state.dragStartX) * 0.28, -40, 40);
    rig.quiltRight.x = nextLift;
    rig.quiltRight.target = nextLift;
    rig.quiltRight.v = 0;
    rig.quiltLeft.set(clamp(nextLift * 0.94, 0, 1), 130, 16);
    rig.quiltPullX.set(pullX, 175, 18);

    // REAL-TIME CORGI LINKAGE WHILE DRAGGING QUILT:
    const p = clamp(nextLift, 0, 1);
    rig.tuck.set(p, 145, 17);
    rig.lean.set(0, 130, 16);
    rig.alertMix.set(clamp(1 - p * 1.4, 0, 1) * (state.pose === "alert" ? 1 : 0), 160, 18);

    if (state.covered) {
      say(p <= 0.42 ? "松手掀开被子。" : "往下拖，掀开被子。", 0);
    } else {
      say(p >= 0.58 ? "松手盖好被子。" : "把被角拖到它下巴边。", 0);
    }
  }

  function endQuiltDrag(commit) {
    if (!state.draggingQuilt) return;
    const lift = state.dragLift;
    const start = quiltDragStart;
    quiltDragStart = undefined;
    state.draggingQuilt = false;
    publishUi({ dragging: false });

    const willCover = state.covered ? lift > 0.42 : lift >= 0.58;
    if (commit && willCover && !state.covered) {
      setPose("covered");
    } else if (commit && !willCover && state.covered) {
      setPose("alert");
    } else {
      state.rollTarget = quiltDragStartRollTarget;
      for (const [spring, target, stiffness, damping] of start) {
        spring.set(target, stiffness, damping);
      }
      if (state.covered) say("被子盖好啦，点点耳朵叫醒它。");
      else if (state.pose === "belly") say("可以来回挠挠它的肚皮。");
      else say("它又探出头看你啦。");
    }
  }

  function touchStart(e, fromGrab) {
    if (activePointer || !lastUi.ready) return;
    activePointer = { id: e.pointerId };
    lookUntil = 0;
    const pt = screenToStage(e.x, e.y);
    const grip = grabPosition();
    if (fromGrab || (lastUi.ready && Math.hypot(e.x - grip.x, e.y - grip.y) <= 24)) {
      beginQuiltDrag(pt.x, pt.y);
      return;
    }
    state.pointerX = pt.x;
    state.pointerY = pt.y;
    state.pointerActive = true;
    const start = { startX: pt.x, startY: pt.y, lastX: pt.x, lastY: pt.y, dist: 0 };
    if (lastUi.ready) {
      for (const [kind, bounds] of [["voice", voiceBounds], ["reset", resetBounds]]) {
        const button = bounds(view.w, controls);
        if (e.x >= button.x && e.x <= button.x + button.width
            && e.y >= button.y && e.y <= button.y + button.height) {
          gesture = { ...start, kind };
          return;
        }
      }
    }

    // 0. Check Moon Easter egg in upper-left night sky!
    if (Math.hypot(pt.x - nightSky.moonX, pt.y - nightSky.moonY) < 42) {
      gesture = { ...start, kind: "moon" };
      return;
    }

    // 1. Check belly hit first when rolled over onto the quilt
    if (state.rollProgress > 0.62 && hitEllipse(pt.x, pt.y, state.bellyHit)) {
      gesture = { ...start, kind: "belly" };
      rig.squashX.impulse(0.95);
      rig.squashY.impulse(-0.85);
      return;
    }

    // 2. When upright & uncovered: check precision body parts BEFORE generic head hit!
    if (!state.covered && state.rollProgress < 0.25) {
      // Action #1: Black Nose Boop!
      if (hitEllipse(pt.x, pt.y, state.noseHit)) {
        gesture = { ...start, kind: "nose" };
        rig.headSquish.impulse(-0.45);
        return;
      }
      // Action #2: Left or Right Single-Ear Pinch & Bounce!
      if (hitEllipse(pt.x, pt.y, state.earLHit)) {
        gesture = { ...start, kind: "earL" };
        state.earPullSide = -1;
        state.earPullAmt = 0.28;
        return;
      }
      if (hitEllipse(pt.x, pt.y, state.earRHit)) {
        gesture = { ...start, kind: "earR" };
        state.earPullSide = 1;
        state.earPullAmt = 0.28;
        return;
      }
    }

    // A visible patch of quilt takes precedence over the part of the head hidden behind it.
    if (state.covered && pt.y >= getQuiltVisualTopY(pt.x)) {
      gesture = { ...start, kind: "quiltBody" };
      return;
    }

    if (isOnHead(pt.x, pt.y)) {
      gesture = { ...start, kind: "head" };
      rig.headSquish.impulse(1.8);
      return;
    }

    if (!state.covered && isOnQuiltRim(pt.x, pt.y)) {
      beginQuiltDrag(pt.x, pt.y);
      return;
    }

    gesture = { ...start, kind: "background" };
  }

  function touchMove(e) {
    if (e.pointerId !== activePointer?.id) return;
    const pt = screenToStage(e.x, e.y);
    state.pointerX = pt.x;
    state.pointerY = pt.y;
    state.pointerActive = true;

    if (state.draggingQuilt) {
      moveQuiltDrag(pt.x, pt.y);
      return;
    }

    if (gesture) {
      const dx = pt.x - gesture.lastX;
      const dy = pt.y - gesture.lastY;
      const step = Math.hypot(dx, dy);
      gesture.dist += step;
      gesture.lastX = pt.x;
      gesture.lastY = pt.y;

      // If user starts dragging on covered quilt body (>14px), transition smoothly into real quilt drag!
      if (gesture.kind === "quiltBody" && gesture.dist > 14) {
        const sx = gesture.startX;
        const sy = gesture.startY;
        gesture = null;
        beginQuiltDrag(sx, sy);
        moveQuiltDrag(pt.x, pt.y);
        return;
      }

      // Live elastic ear-tug while holding left or right ear!
      if (gesture.kind === "earL" || gesture.kind === "earR") {
        const pullDown = clamp((pt.y - gesture.startY) / 68, -0.25, 0.85);
        state.earPullAmt = clamp(0.24 + pullDown, -0.18, 0.92);
        state.earPullX = clamp((pt.x - gesture.startX) / 90, -0.5, 0.5);
        return;
      }

      if (gesture.dist > 12 && (gesture.kind === "head" || gesture.kind === "nose" || gesture.kind === "belly")) {
        const effectiveKind = gesture.kind === "nose" ? "head" : gesture.kind;
        publishUi({ hint: false });
        state.lastInteractAt = clock();
        state.rubbingPart = effectiveKind;
        state.rubEnergy = clamp(state.rubEnergy + step * 0.018, 0.35, 1);
        state.rubVelX = clamp(dx * 0.16, -1, 1);

        if (effectiveKind === "head") {
          state.rubAccum += step;
          if (Math.random() < 0.16) spawnParticle("heart", pt.x, pt.y - 16);
          if (!state.covered && state.pose !== "belly" && state.rubAccum > 320) {
            state.rubAccum = 0;
            gesture = null;
            state.rubbingPart = null;
            setPose("belly");
          } else if (state.pose === "rest") {
            rig.alertMix.set(1, 220, 22);
          }
        } else if (effectiveKind === "belly") {
          if (Math.random() < 0.26) {
            spawnParticle(Math.random() < 0.65 ? "heart" : "sparkle", pt.x, pt.y - 16);
          }
          say("肚皮软乎乎的，舒服得直扭呢～", 1600);
        }
      }
      return;
    }

  }

  function finishInteraction(cancel) {
    const current = gesture;
    const wasRub = state.rubbingPart !== null;
    activePointer = null;
    gesture = null;
    state.pointerActive = false;
    state.rubbingPart = null;
    state.rubAccum = cancel ? 0 : state.rubAccum * 0.4;
    state.earPullSide = 0;
    state.earPullAmt = 0;
    state.earPullX = 0;
    if (cancel) {
      lastBgTapAt = null;
      lookUntil = 0;
    }

    if (state.draggingQuilt) {
      endQuiltDrag(!cancel);
      return;
    }
    if (cancel || !current) return;

    const { kind, dist, lastX, lastY } = current;
    if (kind === "earL" || kind === "earR") {
      triggerEarNuzzle(kind === "earL" ? -1 : 1);
      return;
    }

    if (wasRub || dist > 16) return;
    if (kind === "reset") {
      reset();
    } else if (kind === "voice") {
      onVoice?.();
    } else if (kind === "moon") {
      triggerMoonChime();
      lookUntil = clock() + 460;
    } else if (kind === "quiltBody") {
      triggerPeekaboo();
    } else if (kind === "nose") {
      triggerNoseBoop();
    } else if (kind === "head") {
      handleHeadTap(lastX, lastY);
    } else if (kind === "belly") {
      rig.squashX.impulse(1.35);
      rig.squashY.impulse(-1.2);
      state.rubEnergy = 0.72;
      spawnParticle("heart", lastX, lastY - 14);
      say("左右来回搓它的肚皮，点头顶可以翻回来哦。");
    } else if (kind === "background") {
      // Gentle stardust burst wherever you tap in the starry night sky!
      for (let k = 0; k < 3; k++) {
        spawnParticle("sparkle", lastX + (k - 1) * 10, lastY, (k - 1) * 24, -20 - Math.random() * 16);
      }
      const now = clock();
      if (lastBgTapAt !== null && now - lastBgTapAt < 380 && !state.covered && state.rollProgress < 0.25) {
        lastBgTapAt = null;
        setPose("alert", { quiet: true });
        triggerWakeStretch(true);
      } else {
        lastBgTapAt = now;
        lookUntil = now + 460;
      }
    }
  }

  function touchEnd(e, canceled) {
    if (e.pointerId === activePointer?.id) finishInteraction(canceled);
  }

  function cancelTouch() {
    if (activePointer) finishInteraction(true);
  }

  function reset() {
    finishInteraction(true);
    state.rubEnergy = 0;
    state.rubVelX = 0;
    state.earBlushTimer = 0;
    particles.length = 0;
    setPose("rest", { quiet: true });
    glanceAtControl("reset");
    say("它探出头，等你摸一摸。");
  }

  // =========================================================================
  // 8. Soft-Body Deformed Sprite Renderer (24 Horizontal Mesh Strips)
  //    Supports rendering into any target context (main or offscreen morph buffer!)
  // =========================================================================
  const eyeTextures = new Map();

  function drawDeformedSprite(key, cx, cy, rot, scaleX, scaleY, opts = {}, targetCtx = ctx) {
    const sp = SPRITES[key];
    if (!loadedSheets.has(sp.sheet)) return;

    const dw = sp.sw * sp.scale;
    const dh = sp.sh * sp.scale;
    const {
      alpha = 1,
      swayX = 0,       // lateral top-head sway (rubbing / cursor)
      squishTop = 0,   // downward plush squish on head
      breath = 0,      // chest breathing amplitude
      bellyWiggle = 0, // tummy jiggle on belly rub / plush landing inertia
      skewX = 0,
      earBendL = 0,    // independent left-ear vertical/outward bounce!
      earBendR = 0,    // independent right-ear vertical/outward bounce!
      gazeX = 0,
      gazeY = 0
    } = opts;

    if (alpha <= 0.005) return;

    const img = images[sp.sheet];
    const irisX = Math.round(clamp(gazeX, -1, 1) * 32) / 4;
    const irisY = Math.round(clamp(gazeY, -1, 1) * 22) / 4;
    let texture;
    if (irisX || irisY) {
      if (!eyeTextures.has(key)) eyeTextures.set(key, createEyeTexture(key, img, sp, createSurface));
      texture = eyeTextures.get(key)?.draw(irisX, irisY);
      if (!texture) eyeTextures.set(key, null);
    }
    const source = texture ?? img;
    const sourceX = texture ? 0 : sp.sx;
    const sourceY = texture ? 0 : sp.sy;

    targetCtx.save();
    targetCtx.globalAlpha = clamp(alpha, 0, 1);
    targetCtx.translate(cx, cy);
    targetCtx.rotate(rot);
    targetCtx.scale(scaleX, scaleY);

    const ox = -dw * sp.ax;
    const oy = -dh * sp.ay;
    const strips = 24;
    const srcStep = sp.sh / strips;
    const dstStep = dh / strips;
    const hasEarBend = (Math.abs(earBendL) > 0.004 || Math.abs(earBendR) > 0.004);

    // Helper: continuous C1-smooth 2D vertex displacement for upper ear/head region!
    const earZoneV = 0.34;
    const earDisp = (u, v) => {
      if (!hasEarBend || v >= earZoneV) return { dx: 0, dy: 0 };
      const wv = Math.pow(smoothstep(earZoneV, 0.0, v), 1.25);
      const wL = smoothstep(0.46, 0.20, u);
      const wR = smoothstep(0.54, 0.80, u);
      return {
        dx: (-earBendL * 15 * wL + earBendR * 15 * wR) * wv,
        dy: (earBendL * 23 * wL + earBendR * 23 * wR) * wv
      };
    };

    for (let i = 0; i < strips; i++) {
      const v0 = i / strips;
      const v1 = (i + 1) / strips;
      const vm = (v0 + v1) * 0.5;

      const headWeight = Math.pow(1 - vm, 1.55);
      const chestBell = Math.sin(clamp((vm - 0.25) / 0.75, 0, 1) * Math.PI);
      const wiggleX = bellyWiggle * Math.sin(state.wigglePhase + vm * 4.2) * (0.4 + 0.6 * vm);

      const bandScaleX = 1 + breath * 0.018 * chestBell + squishTop * 0.032 * headWeight;
      const bandShiftX = swayX * headWeight + skewX * (0.5 - vm) * 34 + wiggleX;
      const bandShiftY =
        squishTop * 14 * headWeight -
        breath * 3.8 * (0.35 + 0.65 * chestBell);

      const drawW = dw * bandScaleX;
      const drawX = ox + (dw - drawW) * 0.5 + bandShiftX;
      const drawY = oy + i * dstStep + bandShiftY;
      const overlap = i < strips - 1 ? 1.35 : 0;

      if (hasEarBend && v0 < earZoneV) {
        const subCols = 20;
        const srcColW = sp.sw / subCols;
        for (let j = 0; j < subCols; j++) {
          const u0 = j / subCols;
          const u1 = (j + 1) / subCols;
          const um = (u0 + u1) * 0.5;
          const dLeft = earDisp(u0, vm);
          const dRight = earDisp(u1, vm);
          const dTop = earDisp(um, v0);
          const dBot = earDisp(um, v1);

          const x0 = drawX + u0 * drawW + dLeft.dx;
          const x1 = drawX + u1 * drawW + dRight.dx;
          const y0 = drawY + dTop.dy;
          const y1 = drawY + dstStep + dBot.dy;

          const cellW = Math.max(0.5, x1 - x0);
          const cellH = Math.max(0.5, y1 - y0);
          targetCtx.drawImage(
            source,
            sourceX + j * srcColW, sourceY + i * srcStep, srcColW + 0.4, srcStep + 0.4,
            x0, y0, cellW + 1.0, cellH + overlap
          );
        }
      } else {
        targetCtx.drawImage(
          source,
          sourceX, sourceY + i * srcStep, sp.sw, srcStep,
          drawX, drawY, drawW, dstStep + overlap
        );
      }
    }

    targetCtx.restore();
  }

  // Draws a single 100%-opaque sprite into an offscreen buffer, then blits onto main ctx at 'opacity'
  // -> Completely eliminates strip-overlap zebra lines during smooth morphs!
  function blitSpriteOpaqueThenFade(buf, bufCtx, opacity, drawFn) {
    if (opacity <= 0.005) return;
    if (!bufCtx) {
      if (opacity >= 0.5) drawFn(ctx);
      return;
    }
    if (opacity >= 0.995) {
      drawFn(ctx);
      return;
    }
    bufCtx.setTransform(MORPH_DPR, 0, 0, MORPH_DPR, 0, 0);
    bufCtx.clearRect(0, 0, STAGE_W, STAGE_H);
    drawFn(bufCtx);
    ctx.save();
    ctx.globalAlpha = clamp(opacity, 0, 1);
    ctx.drawImage(buf, 0, 0, buf.width, buf.height, 0, 0, STAGE_W, STAGE_H);
    ctx.restore();
  }

  // =========================================================================
  // 9. Simulation Update (Biomechanical Roll Physics + Night Sky + Idle)
  // =========================================================================
  function updateNightAtmosphere(dt) {
    nightSky.time += dt;
    nightSky.moonPulse = Math.max(0, nightSky.moonPulse - dt * 1.4);

    // Moon click halo ripples
    for (let i = nightSky.moonRipples.length - 1; i >= 0; i--) {
      const rp = nightSky.moonRipples[i];
      rp.age += dt;
      if (rp.age >= rp.life) nightSky.moonRipples.splice(i, 1);
    }

    // Periodic wishing shooting stars
    if (!reducedMotion.matches) {
      nightSky.nextMeteorIn -= dt;
      if (nightSky.nextMeteorIn <= 0) {
        launchMeteor(false);
        nightSky.nextMeteorIn = 6.5 + Math.random() * 6.5;
      }
    }
    for (let i = nightSky.meteors.length - 1; i >= 0; i--) {
      const m = nightSky.meteors[i];
      m.age += dt;
      if (m.age >= m.life) { nightSky.meteors.splice(i, 1); continue; }
      m.x += m.vx * dt;
      m.y += m.vy * dt;
    }

    // Gently drifting night-sky clouds
    if (!reducedMotion.matches) {
      for (const c of nightSky.clouds) {
        c.u = (c.u + c.speed * dt) % 1.35;
      }
    }

    // Interactive floating warm fireflies (softly swirl away from pointer!)
    const ptrScreen = state.pointerActive ? stageToScreen(state.pointerX, state.pointerY) : null;
    for (const f of nightSky.fireflies) {
      const tx = f.baseU * view.w + Math.sin(nightSky.time * f.speedX + f.phase) * f.ampX;
      const ty = f.baseV * view.h + Math.cos(nightSky.time * f.speedY + f.phase * 1.3) * f.ampY;
      if (f.x === 0 && f.y === 0) { f.x = tx; f.y = ty; }

      // Gentle elastic pull toward drifting home point
      f.vx += (tx - f.x) * 2.2 * dt;
      f.vy += (ty - f.y) * 2.2 * dt;

      // Soft playful swirl when cursor moves near a firefly!
      if (ptrScreen) {
        const dx = f.x - ptrScreen.x;
        const dy = f.y - ptrScreen.y;
        const d2 = dx * dx + dy * dy;
        if (d2 > 4 && d2 < 120 * 120) {
          const d = Math.sqrt(d2);
          const push = (1 - d / 120) * 165 * dt;
          f.vx += (dx / d) * push - (dy / d) * push * 0.45;
          f.vy += (dy / d) * push + (dx / d) * push * 0.45;
        }
      }
      f.vx *= Math.pow(0.18, dt);
      f.vy *= Math.pow(0.18, dt);
      f.x += f.vx * dt;
      f.y += f.vy * dt;
    }
  }

  function update(dt, now) {
    updateNightAtmosphere(dt);

    // 0. Biomechanical Gravity-Driven 6-Frame Roll Integration:
    //    Forward (0 -> 1, ~1.12s): rest -> rollPrep (crouch & lift paw) -> rollIn -> rollSide -> rollMid -> belly
    //    Reverse (1 -> 0, ~1.05s): belly -> rollMid (close tongue) -> rollSide -> rollIn -> rollPrep (brace paw push-up!) -> rest/alert
    const rDiff = state.rollTarget - state.rollProgress;
    if (Math.abs(rDiff) > 0.0005 || Math.abs(state.rollVel) > 0.0005) {
      const goingToBelly = state.rollTarget > state.rollProgress;
      const r = state.rollProgress;
      const speedMult = goingToBelly
        ? (r < 0.28 ? 0.96 : (r < 0.78 ? 1.24 : 0.94))
        : (r > 0.74 ? 1.18 : (r > 0.30 ? 1.30 : (r > 0.14 ? 1.04 : 1.12)));
      const desiredVel = Math.sign(rDiff) * Math.min(Math.abs(rDiff) * 4.5, 1.08) * speedMult;
      state.rollVel = lerp(state.rollVel, desiredVel, clamp(dt * 10, 0, 1));
      const prevR = state.rollProgress;
      state.rollProgress = clamp(state.rollProgress + state.rollVel * dt, 0, 1);

      // Trigger real heavy plush mattress landing bounce when Corgi settles into belly!
      if (goingToBelly && !state.rollLanded && prevR < 0.82 && state.rollProgress >= 0.82) {
        state.rollLanded = true;
        state.landWobble = 1.0;
        rig.rollImpact.impulse(2.1);
        rig.quiltDip.impulse(2.9);
        rig.squashX.impulse(0.72);
        rig.squashY.impulse(-0.82);
      }
      if (!goingToBelly && state.rollProgress < 0.74) {
        state.rollLanded = false;
      }
      // Clean upright ear-perk finish right as reverse roll completes push-up from rollPrep -> upright!
      if (!goingToBelly && state.pendingAlertOnRise && prevR >= 0.13 && state.rollProgress < 0.13) {
        state.pendingAlertOnRise = false;
        rig.alertMix.set(1, 320, 24);
        rig.lean.set(0.14, 160, 16);
        rig.eyeGlint.snap(0.9);
        rig.eyeGlint.set(0, 48, 12);
        rig.hopY.impulse(-54);
        rig.squashY.impulse(1.1);
        rig.squashX.impulse(-0.75);
        rig.tilt.impulse(-1.1);
      }
    } else {
      state.rollProgress = state.rollTarget;
      state.rollVel = 0;
      if (state.pendingAlertOnRise && state.rollProgress < 0.15) {
        state.pendingAlertOnRise = false;
        rig.alertMix.set(1, 320, 24);
      }
    }
    rig.rollT.x = state.rollProgress;
    rig.rollT.v = state.rollVel;

    // Decay post-landing plush tummy/paw inertia wobble
    if (state.landWobble > 0.005) {
      state.landWobble = Math.max(0, state.landWobble - dt * 1.65);
      state.wigglePhase += dt * 14 * state.landWobble;
    }

    // 1. Continuous smooth breathing (NEVER hard-paused on motion!)
    const breathRate = state.covered ? 1.55 : 2.05;
    state.breathPhase += dt * breathRate;

    // 2. Smoothly decay rub energy
    if (!state.rubbingPart) {
      state.rubEnergy = Math.max(0, state.rubEnergy - dt * 2.4);
      state.rubVelX *= Math.pow(0.05, dt);
    } else {
      state.wigglePhase += dt * (state.rubbingPart === "belly" ? 22 : 8);
    }
    if (state.rubEnergy > 0.04 && state.rollProgress > 0.6) {
      state.wigglePhase += dt * 18 * state.rubEnergy;
    }

    // 3. Gentle auto-relax from alert/lean after 7s idle
    const idleSec = (now - state.lastInteractAt) / 1000;
    if (!state.draggingQuilt && !state.rubbingPart && (state.pose === "alert" || state.pose === "lean") && idleSec > 7.5) {
      setPose("rest", { silent: true, quiet: true });
    }

    // 4. Cozy sleepy Zzz when covered and quiet
    if (state.covered && !state.draggingQuilt && idleSec > 3.5) {
      state.zzzTimer -= dt;
      if (state.zzzTimer <= 0) {
        state.zzzTimer = 1.9 + Math.random() * 0.8;
        spawnParticle("zzz", state.headHit.x + 68, state.headHit.y - 54, 12, -24);
      }
    }

    // 5. Dynamic soft-body targets from cursor, rubbing & Combo 1 special micro-actions!
    const headRub = state.rubbingPart === "head" ? state.rubEnergy : 0;
    const bellyRub = state.rubbingPart === "belly" ? state.rubEnergy : 0;
    const followTouch = state.pointerActive && (
      gesture?.kind === "background" || gesture?.kind === "moon" ||
      gesture?.kind === "voice" || gesture?.kind === "reset"
    );
    const canFollow = !reducedMotion.matches && !state.covered && !state.draggingQuilt &&
      state.rollTarget === 0 && state.rollProgress < 0.16 &&
      state.sneezeTimer < 0 && state.stretchTimer < 0;
    const follow = canFollow && (followTouch || (!activePointer && now < lookUntil));
    const gaze = follow || (canFollow && state.pointerActive && !state.rubbingPart && !state.earPullSide);
    const targetX = clamp((state.pointerX - STAGE_W / 2) / 210, -1, 1);
    const targetY = clamp((state.pointerY - 256) / 180, -1, 1);
    if (follow && followTouch) state.lastInteractAt = now;
    rig.followX.set(follow ? targetX : 0);
    rig.followY.set(follow ? targetY : 0);
    rig.gazeX.set(gaze ? targetX : 0);
    rig.gazeY.set(gaze ? targetY : 0);

    const lookX = (state.pointerActive && !followTouch && !state.covered && state.rollProgress < 0.2)
      ? clamp((state.pointerX - state.headHit.x) / 220, -1, 1)
      : 0;

    let extraSwayX = 0;
    let extraTilt = 0;
    let extraSquish = 0;
    let extraSqX = 0;
    let extraSqY = 0;
    let extraHopY = 0;

    // Action #1: Nose Boop -> Inhale Recoil + Crisp Sneeze Burst & Fluffy Head-Shake!
    state.sneezeShakeX = 0;
    state.sneezeShakeRot = 0;
    if (state.sneezeTimer >= 0) {
      state.sneezeTimer += dt;
      const st = state.sneezeTimer;
      if (st < 0.16) {
        const p = smoothstep(0, 0.16, st);
        extraSqY += 0.048 * p;
        extraSqX -= 0.030 * p;
        extraHopY -= 10 * p;
        extraSquish -= 0.14 * p;
      } else if (st < 0.46) {
        if (!state.sneezePuffed) {
          state.sneezePuffed = true;
          rig.alertMix.set(1, 520, 34);
          rig.headSquish.impulse(1.8);
          for (let k = 0; k < 3; k++) {
            spawnParticle("puff", state.noseHit.x + (k - 1) * 14, state.noseHit.y + 8, (k - 1) * 52, -10 - Math.random() * 18);
          }
          say("阿嚏！戳黑鼻头痒痒的，甩甩毛有点懵～");
        }
        const env = Math.pow(Math.sin(((st - 0.16) / 0.30) * Math.PI), 1.35);
        const wave = Math.sin((st - 0.16) * 42);
        state.sneezeShakeX = wave * 13 * env;
        state.sneezeShakeRot = wave * 0.048 * env;
        extraSquish += 0.24 * env;
        extraSqX += 0.032 * env;
        extraSqY -= 0.042 * env;
      } else if (st < 0.84) {
        const env = 1 - smoothstep(0.46, 0.84, st);
        extraTilt -= 0.068 * env;
        if (st < 0.54) rig.eyeGlint.set(0.65, 95, 14);
        if (st > 0.66) rig.alertMix.set(state.sneezeReturnAlert, 480, 32);
      } else {
        state.sneezeTimer = -1;
        rig.eyeGlint.set(0, 100, 14);
      }
    }

    // Action #6: Covered Under-Blanket Wriggle & Peekaboo!
    if (state.peekTimer >= 0) {
      state.peekTimer += dt;
      const pt = state.peekTimer;
      if (!state.covered) {
        state.peekTimer = -1;
        rig.quiltBumpH.set(0, 95, 14);
        rig.peekLiftY.set(0, 130, 15);
      } else if (pt < 0.82) {
        const bell = Math.pow(Math.sin((pt / 0.82) * Math.PI), 1.2);
        rig.quiltBumpH.set(19 * bell, 90, 13);
        rig.quiltBumpX.set(290 + Math.sin(pt * 6.4) * 46, 85, 12.5);
        if (pt > 0.58) {
          rig.peekLiftY.set(-22, 110, 14);
        }
      } else if (pt < 1.72) {
        if (!state.peekChirped) {
          state.peekChirped = true;
          rig.alertMix.set(1, 240, 21);
          rig.eyeGlint.snap(0.92);
          rig.eyeGlint.set(0, 48, 12);
          rig.quiltBumpH.set(0, 90, 14);
          spawnParticle("sparkle", state.headHit.x - 42, state.headHit.y - 36);
          say("咻——被窝里偷偷探出小脸瞄你一眼！");
        }
        rig.peekLiftY.set(-96, 125, 13.5);
        extraTilt -= 0.085;
      } else if (pt < 2.28) {
        rig.peekLiftY.set(0, 105, 15);
        rig.alertMix.set(0, 135, 18);
        rig.blush.set(0.55, 85, 15);
        if (pt > 2.15) say("躲猫猫被发现啦，害羞钻回被窝～");
      } else {
        state.peekTimer = -1;
        rig.peekLiftY.set(0, 120, 15);
        rig.blush.set(0, 80, 15);
      }
    }

    // Action #8: Wake-Up Big Morning Stretch + Smooth 6Hz Fluffy Fur Shake!
    state.stretchShakeX = 0;
    state.stretchShakeRot = 0;
    if (state.stretchTimer >= 0) {
      state.stretchTimer += dt;
      const wt = state.stretchTimer;
      if (wt < 0.14) {
        const p = Math.sin((wt / 0.14) * Math.PI);
        extraSqY -= 0.03 * p;
        extraSqX += 0.025 * p;
        extraHopY += 8 * p;
      } else if (wt < 0.62) {
        const env = Math.pow(Math.sin(((wt - 0.14) / 0.48) * Math.PI), 1.15);
        extraSqY += 0.11 * env;
        extraSqX -= 0.052 * env;
        extraHopY -= 26 * env;
        extraTilt -= 0.055 * env;
        extraSquish -= 0.22 * env;
      } else if (wt < 1.00) {
        if (!state.stretchShook) {
          state.stretchShook = true;
          spawnParticle("sparkle", state.headHit.x - 54, state.headHit.y - 34);
          spawnParticle("sparkle", state.headHit.x + 56, state.headHit.y - 28);
        }
        const env = Math.pow(Math.sin(((wt - 0.62) / 0.38) * Math.PI), 1.25);
        const wave = Math.sin((wt - 0.62) * 38);
        state.stretchShakeX = wave * 12 * env;
        state.stretchShakeRot = wave * 0.044 * env;
      } else if (wt < 1.22) {
        if (wt < 1.06) {
          rig.eyeGlint.snap(0.85);
          rig.eyeGlint.set(0, 52, 12);
        }
      } else {
        state.stretchTimer = -1;
      }
    }

    // Independent left/right ear spring targets (active while user pinches/pulls an ear)
    rig.earBendL.set(state.earPullSide === -1 ? state.earPullAmt : 0, 210, 11.2);
    rig.earBendR.set(state.earPullSide === 1 ? state.earPullAmt : 0, 210, 11.2);
    const earNuzzleTilt = state.earPullSide * 0.12 * Math.max(0.28, state.earPullAmt) + state.earPullX * 0.08;

    rig.headSwayX.set(lookX * 7 + state.rubVelX * 19 + extraSwayX, 150, 14);
    const leanSoften = state.pose === "lean" ? 0.24 : 0;
    rig.headSquish.set(Math.max(headRub * 0.95, leanSoften) + extraSquish, 185, 16);
    const poseTilt = state.pose === "alert"
      ? -0.115
      : (state.pose === "lean" ? 0.125 : (state.covered ? -0.04 : 0));
    rig.tilt.set(
      poseTilt + lookX * 0.028 + state.rubVelX * 0.08 + extraTilt + earNuzzleTilt,
      142, 14.5
    );
    rig.hopY.set(extraHopY, 150, 16);

    if (state.earBlushTimer > 0) state.earBlushTimer = Math.max(0, state.earBlushTimer - dt);
    if (headRub > 0.1) {
      rig.blush.set(Math.max(state.pose === "lean" ? 1 : 0, headRub * 0.85), 95, 15);
    } else if (state.earPullSide !== 0 || state.earBlushTimer > 0) {
      rig.blush.set(0.82, 95, 15);
    } else if (state.pose !== "lean" && state.pose !== "alert" && state.peekTimer < 0) {
      rig.blush.set(0, 85, 16);
    }

    const sqX = 1 + headRub * 0.032 + bellyRub * 0.025 * Math.sin(state.wigglePhase) + extraSqX;
    const sqY = 1 - headRub * 0.038 - bellyRub * 0.025 * Math.sin(state.wigglePhase) + extraSqY;
    rig.squashX.set(sqX, 200, 16);
    rig.squashY.set(sqY, 200, 16);

    // Duvet weight depression tracks Corgi continuously as it rolls over the rim & lands!
    const dipTarget = smoothstep(0.18, 0.84, state.rollProgress);
    rig.quiltDip.set(dipTarget, 120, 10.5);
    rig.quiltDipX.set(lerp(302, 286, smoothstep(0.20, 0.90, state.rollProgress)), 110, 15);
    rig.rollImpact.set(0, 175, 12);

    // Sub-stepped springs for rock-solid smoothness
    const sub = 2;
    const sdt = Math.min(dt, 0.033) / sub;
    for (let s = 0; s < sub; s++) {
      for (const k in rig) {
        if (k === "rollT") continue;
        if (state.draggingQuilt && k === "quiltRight") continue;
        rig[k].step(sdt);
      }
    }

    // Update particles
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.age += dt;
      if (p.age >= p.life) { particles.splice(i, 1); continue; }
      p.x += (p.vx + Math.sin(p.age * 4 + p.wobble) * 14) * dt;
      p.y += p.vy * dt;
      p.vy *= Math.pow(0.68, dt);
    }
  }

  // =========================================================================
  // 10. Render Corgi Layer — 6-Frame Seamless Bidirectional Roll Engine!
  //     Behind quilt: rest [0..0.19] <-> rollPrep [0.11..0.37] (brace paw push-up!)
  //     Above quilt : rollIn [0.29..0.55] <-> rollSide [0.47..0.72]
  //                   <-> rollMid [0.64..0.88] <-> belly [0.80..1.00]
  // =========================================================================
  function getMattressContact(r) {
    // Smooth grounded contact curve across rollIn -> rollSide -> rollMid -> belly
    const cx = lerp(296, 286, smoothstep(0.28, 0.96, r));
    const impactSink = rig.rollImpact.x * 8.5;
    const cy = lerp(522, 598, smoothstep(0.30, 0.86, r)) + impactSink;
    return { x: cx, y: cy };
  }

  function drawCorgi(phase) {
    // phase: "behind" | "above"
    const r = clamp(state.rollProgress, 0, 1);
    const lean = clamp(rig.lean.x, 0, 1.15);
    const tuck = clamp(rig.tuck.x, 0, 1.1);
    const breath = Math.sin(state.breathPhase);
    const bellyRub = state.rubbingPart === "belly" ? state.rubEnergy : 0;

    // ------------------------------------------------------------------
    // Layer 1 (BEHIND QUILT): rest [0..0.175] <-> rollPrep [0.130..0.348]
    //   In forward: leans & lifts right paw onto chest before rolling out.
    //   In reverse: plants left paw behind rim to push cleanly upright!
    // ------------------------------------------------------------------
    if (phase === "behind") {
      if (r >= 0.348) return;

      // 1A. Upright sitting rest/alert [0.000 .. 0.175]
      if (r < 0.175) {
        const tLean = smoothstep(0, 0.165, r);
        const fadeOutT = smoothstep(0.130, 0.175, r);
        const opRest = r > 0.130 ? clamp((1 - fadeOutT) * 2.0, 0, 1) : 1;
        const followWeight = (1 - smoothstep(0.05, 0.14, r)) * (1 - smoothstep(0.2, 0.8, tuck));
        const followSway = rig.followX.x * 14 * followWeight;

        const baseX = 300 + lean * 8 - tuck * 6 - 6 * tLean;
        const baseY = 566 - lean * 20 + tuck * 46 + rig.hopY.x * 0.35 + rig.peekLiftY.x + 14 * tLean
          + rig.followY.x * 14 * followWeight;
        const baseScale = 1 + lean * 0.068 - tuck * 0.025;
        const sx = baseScale * rig.squashX.x;
        const sy = baseScale * rig.squashY.x * (1 - tLean * 0.025);
        const rot = rig.tilt.x - 0.11 * tLean + state.sneezeShakeRot + state.stretchShakeRot
          + rig.followX.x * 0.07 * followWeight;

        if (r < 0.16) {
          const spRef = SPRITES.rest;
          const dwRef = spRef.sw * spRef.scale;
          const dhRef = spRef.sh * spRef.scale;
          const cosR = Math.cos(rot), sinR = Math.sin(rot);
          const toWorld = (u, v) => {
            const lx = ((u - spRef.ax) * dwRef + followSway * Math.pow(1 - v, 1.55)) * sx;
            const ly = (v - spRef.ay) * dhRef * sy;
            return { x: baseX + lx * cosR - ly * sinR, y: baseY + lx * sinR + ly * cosR };
          };
          const noseW = toWorld(0.490, 0.434);
          const earLW = toWorld(0.240, 0.160);
          const earRW = toWorld(0.789, 0.213);
          const headW = toWorld(spRef.ax, spRef.ay - 310 / dhRef);

          state.headHit.x = headW.x + rig.headSwayX.x * 0.4;
          state.headHit.y = headW.y;
          state.headHit.rx = 118;
          state.headHit.ry = 122;
          state.noseHit.x = noseW.x;
          state.noseHit.y = noseW.y;
          state.earLHit.x = earLW.x;
          state.earLHit.y = earLW.y;
          state.earRHit.x = earRW.x;
          state.earRHit.y = earRW.y;
        }

        const alertW = clamp(rig.alertMix.x, 0, 1);
        const deformOpts = {
          swayX: rig.headSwayX.x + followSway + state.sneezeShakeX + state.stretchShakeX - 4 * tLean,
          squishTop: rig.headSquish.x + 0.08 * tLean,
          breath,
          skewX: clamp(state.rollVel * 0.07, -0.22, 0.22),
          earBendL: rig.earBendL.x,
          earBendR: rig.earBendR.x,
          gazeX: rig.gazeX.x * followWeight,
          gazeY: rig.gazeY.x * followWeight,
          alpha: 1
        };

        const spriteKey = alertW >= 0.5 ? "alert" : "rest";
        blitSpriteOpaqueThenFade(morphBufA, morphCtxA, opRest, (tCtx) => {
          drawDeformedSprite(spriteKey, baseX, baseY, rot, sx, sy, deformOpts, tCtx);
        });

        const blushAmt = clamp(rig.blush.x, 0, 1) * (1 - smoothstep(0.05, 0.16, r));
        const glintAmt = clamp(rig.eyeGlint.x, 0, 1) * (1 - smoothstep(0.05, 0.16, r));
        if (blushAmt > 0.01 || glintAmt > 0.01) {
          const sp = SPRITES.rest;
          const dw = sp.sw * sp.scale;
          const dh = sp.sh * sp.scale;
          const ox = -dw * sp.ax;
          const oy = -dh * sp.ay;
          const mapFacePt = (u, v) => {
            const headWeight = Math.pow(1 - v, 1.55);
            const chestBell = Math.sin(clamp((v - 0.25) / 0.75, 0, 1) * Math.PI);
            return {
              x: ox + u * dw + deformOpts.swayX * headWeight,
              y: oy + v * dh + deformOpts.squishTop * 14 * headWeight - breath * 3.8 * (0.35 + 0.65 * chestBell)
            };
          };

          ctx.save();
          ctx.translate(baseX, baseY);
          ctx.rotate(rot);
          ctx.scale(sx, sy);

          if (blushAmt > 0.01) {
            ctx.globalCompositeOperation = "multiply";
            const cheeks = [mapFacePt(0.345, 0.396), mapFacePt(0.642, 0.398)];
            for (const c of cheeks) {
              const g = ctx.createRadialGradient(c.x, c.y, 2, c.x, c.y, 26);
              g.addColorStop(0, `rgba(244, 140, 138, ${(blushAmt * 0.34).toFixed(3)})`);
              g.addColorStop(0.55, `rgba(248, 168, 162, ${(blushAmt * 0.16).toFixed(3)})`);
              g.addColorStop(1, "rgba(248, 168, 162, 0)");
              ctx.fillStyle = g;
              ctx.beginPath();
              ctx.ellipse(c.x, c.y, 26, 17, 0, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.globalCompositeOperation = "source-over";
          }

          if (glintAmt > 0.02) {
            const eyes = [mapFacePt(0.376, 0.296), mapFacePt(0.602, 0.300)];
            ctx.fillStyle = `rgba(255, 253, 245, ${(glintAmt * 0.85).toFixed(3)})`;
            for (const e of eyes) {
              const s = 5.5 * (0.5 + 0.5 * glintAmt);
              ctx.beginPath();
              ctx.moveTo(e.x, e.y - s);
              ctx.quadraticCurveTo(e.x, e.y, e.x + s, e.y);
              ctx.quadraticCurveTo(e.x, e.y, e.x, e.y + s);
              ctx.quadraticCurveTo(e.x, e.y, e.x - s, e.y);
              ctx.quadraticCurveTo(e.x, e.y, e.x, e.y - s);
              ctx.fill();
            }
          }
          ctx.restore();
        }
      }

      // 1B. NEW Intermediate Frame: rollPrep [0.130 .. 0.348] (crouched & bracing paw!)
      if (r >= 0.130 && r < 0.348) {
        const inT = smoothstep(0.130, 0.175, r);
        const outT = smoothstep(0.312, 0.348, r);
        const opPrep = r < 0.175 ? clamp(inT * 2.0, 0, 1) : (r > 0.312 ? clamp((1 - outT) * 2.0, 0, 1) : 1);
        const segT = clamp((r - 0.130) / 0.218, 0, 1);

        const prepX = lerp(304, 296, smoothstep(0, 1, segT));
        const prepY = lerp(558, 590, smoothstep(0, 1, segT));
        const prepRot = lerp(0.06, -0.10, smoothstep(0, 1, segT));
        const sx = rig.squashX.x;
        const sy = rig.squashY.x;

        blitSpriteOpaqueThenFade(morphBufB, morphCtxB, opPrep, (tCtx) => {
          drawDeformedSprite("rollPrep", prepX, prepY, prepRot, sx, sy, {
            swayX: rig.headSwayX.x * 0.5,
            squishTop: rig.headSquish.x * 0.5,
            breath,
            skewX: clamp(state.rollVel * 0.08, -0.22, 0.22),
            alpha: 1
          }, tCtx);
        });
      }
      return;
    }

    // ------------------------------------------------------------------
    // Layer 2 (ABOVE QUILT): 4 Grounded Rolling Frames [0.312 .. 1.000]
    //   rollIn [0.312..0.528] <-> rollSide [0.492..0.698]
    //   <-> rollMid [0.662..0.865] <-> belly [0.820..1.000]
    //   Crisp 2-frame (~32ms) coverage-preserving handoffs -> ZERO ghosting!
    // ------------------------------------------------------------------
    if (r < 0.312) return;

    const contact = getMattressContact(r);
    const impactSq = rig.rollImpact.x * 0.048;
    const midRollPinch = Math.sin(clamp((r - 0.312) / 0.50, 0, 1) * Math.PI);
    const sx = rig.squashX.x * (1 - midRollPinch * 0.028 + impactSq);
    const sy = rig.squashY.x * (1 + midRollPinch * 0.012 - impactSq * 0.85);

    // Update hitboxes cleanly for rolled belly state
    state.headHit.x = contact.x - 84;
    state.headHit.y = contact.y - 196;
    state.headHit.rx = 98;
    state.headHit.ry = 98;
    state.bellyHit.x = contact.x + 22;
    state.bellyHit.y = contact.y - 110;
    state.bellyHit.rx = 168;
    state.bellyHit.ry = 122;

    const totalBellyWiggle = bellyRub * 7.5 + state.landWobble * 4.4 * Math.sin(state.wigglePhase * 0.9);
    const commonDeform = {
      swayX: rig.headSwayX.x * 0.42,
      squishTop: rig.headSquish.x * 0.45,
      breath,
      bellyWiggle: totalBellyWiggle,
      skewX: clamp(state.rollVel * 0.085, -0.24, 0.24),
      alpha: 1
    };

    // 2A. rollIn [0.312 .. 0.528] — both paws curled, rolling over blanket rim!
    if (r >= 0.312 && r < 0.528) {
      const inT = smoothstep(0.312, 0.348, r);
      const outT = smoothstep(0.492, 0.528, r);
      const op = r < 0.348 ? clamp(inT * 2.0, 0, 1) : (r > 0.492 ? clamp((1 - outT) * 2.0, 0, 1) : 1);
      const segT = clamp((r - 0.312) / 0.216, 0, 1);
      const poseRot = lerp(0.05, -0.12, smoothstep(0, 1, segT));
      blitSpriteOpaqueThenFade(morphBufA, morphCtxA, op, (tCtx) => {
        drawDeformedSprite("rollIn", contact.x, contact.y, poseRot, sx, sy, commonDeform, tCtx);
      });
    }

    // 2B. rollSide [0.492 .. 0.698] — tumbling sideways onto duvet!
    if (r >= 0.492 && r < 0.698) {
      const inT = smoothstep(0.492, 0.528, r);
      const outT = smoothstep(0.662, 0.698, r);
      const op = r < 0.528 ? clamp(inT * 2.0, 0, 1) : (r > 0.662 ? clamp((1 - outT) * 2.0, 0, 1) : 1);
      const segT = clamp((r - 0.492) / 0.206, 0, 1);
      const poseRot = lerp(-0.05, 0.08, smoothstep(0, 1, segT));
      blitSpriteOpaqueThenFade(morphBufB, morphCtxB, op, (tCtx) => {
        drawDeformedSprite("rollSide", contact.x + 6, contact.y + 4, poseRot, sx, sy, commonDeform, tCtx);
      });
    }

    // 2C. NEW Intermediate Frame: rollMid [0.662 .. 0.865] — 3/4 rolled squinting happy smile!
    if (r >= 0.662 && r < 0.865) {
      const inT = smoothstep(0.662, 0.698, r);
      const outT = smoothstep(0.820, 0.865, r);
      const op = r < 0.698 ? clamp(inT * 2.0, 0, 1) : (r > 0.820 ? clamp((1 - outT) * 2.0, 0, 1) : 1);
      const segT = clamp((r - 0.662) / 0.203, 0, 1);
      const poseRot = lerp(-0.07, 0.02, smoothstep(0, 1, segT));
      blitSpriteOpaqueThenFade(morphBufA, morphCtxA, op, (tCtx) => {
        drawDeformedSprite("rollMid", contact.x - 2, contact.y + 2, poseRot, sx, sy, commonDeform, tCtx);
      });
    }

    // 2D. belly [0.820 .. 1.000] — full happy laughing belly-up settle!
    if (r >= 0.820) {
      const inT = smoothstep(0.820, 0.865, r);
      const op = r < 0.865 ? clamp(inT * 2.0, 0, 1) : 1;
      const segT = clamp((r - 0.820) / 0.180, 0, 1);
      const rockOvershoot = Math.sin(clamp((r - 0.82) / 0.18, 0, 1) * Math.PI) * 0.036 - rig.rollImpact.x * 0.045;
      const poseRot = lerp(-0.03, -0.015, smoothstep(0, 1, segT))
        + rockOvershoot
        + Math.sin(state.wigglePhase * 0.6) * 0.032 * bellyRub;
      blitSpriteOpaqueThenFade(morphBufB, morphCtxB, op, (tCtx) => {
        drawDeformedSprite("belly", contact.x - 2, contact.y + 2, poseRot, sx, sy, commonDeform, tCtx);
      });
    }
  }

  // =========================================================================
  // 11. Render Real Knitted Striped Quilt with Curved Column Physics
  //     Zero vertical stripe distortion + 3D fold shading + 1:1 corner sync!
  // =========================================================================
  function drawQuilt() {
    const img = images[1];
    if (!loadedSheets.has(1)) return;

    const sp = SPRITES.quilt;
    const rightLift = rig.quiltRight.x;
    const leftLift = rig.quiltLeft.x;
    const dip = rig.quiltDip.x;
    const pullX = rig.quiltPullX.x;
    const breathHeave = quiltBreath();

    // Overscan blanket width nicely so edges stay lush on wide/tall viewports
    const drawW = QUILT_DRAW_WIDTH;
    const scaleNatural = drawW / sp.sw;
    const startX = (STAGE_W - drawW) * 0.5 + pullX * 0.28;
    const cols = QUILT_COLUMNS;
    const srcColW = sp.sw / cols;
    const dstColW = drawW / cols;

    // Split quilt vertically at 48% (right below the white sherpa folded corner):
    // - Upper 48%: drawn at 100% natural unstretched aspect (sherpa corner & top stripes stay pristine!)
    // - Lower 48%..91% (trimming dark rolled bottom hem): stretches smoothly to viewport bottom
    //   -> ZERO seam, ZERO floating bottom hem, ZERO rectangular cutout artifacts!
    const splitFrac = QUILT_SPLIT;
    const usableEndFrac = QUILT_END;
    const srcTopH = sp.sh * splitFrac;
    const srcBotY = sp.sy + srcTopH;
    const srcBotH = sp.sh * (usableEndFrac - splitFrac);
    const dstTopH = srcTopH * scaleNatural;
    const viewportBottomStage = (view.h - view.oy) / view.scale + 48;

    // Compute exact live position of the white sherpa folded corner (u ≈ 0.825, top + 66px)
    const grabX = startX + drawW * 0.822 + pullX * 0.35;
    const grabLift = getQuiltLiftAt(grabX, rightLift, leftLift, dip, breathHeave, pullX);
    state.grabX = grabX;
    state.grabY = QUILT_BASE_TOP + 66 - grabLift;

    ctx.save();
    for (let i = 0; i < cols; i++) {
      const colX = startX + i * dstColW;
      const colCenter = colX + dstColW * 0.5;
      const liftPx = getQuiltLiftAt(colCenter, rightLift, leftLift, dip, breathHeave, pullX);
      const topY = QUILT_BASE_TOP - liftPx;
      const joinY = topY + dstTopH;
      const botH = Math.max(srcBotH * scaleNatural, viewportBottomStage - joinY);

      // Upper natural-proportion knitted arch + white sherpa corner
      ctx.drawImage(
        img,
        sp.sx + i * srcColW, sp.sy, srcColW + 0.6, srcTopH + 0.5,
        colX, topY, dstColW + 1.2, dstTopH + 1.0
      );

      // Seamless lower knitted stripes flowing all the way past screen bottom
      ctx.drawImage(
        img,
        sp.sx + i * srcColW, srcBotY, srcColW + 0.6, srcBotH,
        colX, joinY, dstColW + 1.2, botH
      );
    }
    ctx.restore();
  }

  function drawParticles() {
    if (!particles.length) return;
    for (const p of particles) {
      const t = p.age / p.life;
      const alpha = t < 0.2 ? t / 0.2 : 1 - smoothstep(0.45, 1, t);
      const scale = t < 0.22 ? lerp(0.45, 1.08, t / 0.22) : lerp(1.08, 0.85, t);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.scale(scale, scale);
      ctx.globalAlpha = clamp(alpha * 0.88, 0, 1);

      if (p.type === "heart") {
        const s = p.size;
        ctx.fillStyle = "#e87e8c";
        ctx.beginPath();
        ctx.moveTo(0, s * 0.35);
        ctx.bezierCurveTo(-s, -s * 0.45, -s * 0.55, -s * 1.15, 0, -s * 0.45);
        ctx.bezierCurveTo(s * 0.55, -s * 1.15, s, -s * 0.45, 0, s * 0.35);
        ctx.fill();
      } else if (p.type === "sparkle") {
        const s = p.size;
        ctx.fillStyle = "#ffe9a8";
        ctx.beginPath();
        ctx.moveTo(0, -s);
        ctx.quadraticCurveTo(0, 0, s, 0);
        ctx.quadraticCurveTo(0, 0, 0, s);
        ctx.quadraticCurveTo(0, 0, -s, 0);
        ctx.quadraticCurveTo(0, 0, 0, -s);
        ctx.fill();
      } else if (p.type === "zzz") {
        ctx.fillStyle = "#d8c8f7";
        ctx.font = `700 ${p.size}px system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("Z", 0, 0);
      } else if (p.type === "puff") {
        const r = p.size * 1.45;
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
        g.addColorStop(0, "rgba(232, 228, 248, 0.42)");
        g.addColorStop(0.55, "rgba(220, 214, 240, 0.16)");
        g.addColorStop(1, "rgba(220, 214, 240, 0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  let lastGrabUpdate = 0;
  function grabPosition() {
    const pos = stageToScreen(state.grabX, state.grabY);
    return {
      x: Math.round(clamp(pos.x, 30, view.w - 30)),
      y: Math.round(clamp(pos.y, 70, view.h - 30))
    };
  }

  function syncGrabButton(grab) {
    const time = clock();
    if (time - lastGrabUpdate < 32) return;
    lastGrabUpdate = time;
    publishUi({ grabX: grab.x, grabY: grab.y });
  }

  function renderHud() {
    const grab = grabPosition();
    const replyOpacity = replyFadeAt === null ? 1 : clamp(1 - (clock() - replyFadeAt) / 280, 0, 1);
    drawPetHud(ctx, { view, controls, grab, ui: lastUi, time: nightSky.time, replyOpacity });
    if (lastUi.ready) syncGrabButton(grab);
  }

  function drawNightAtmosphere() {
    const t = nightSky.time;

    // 1. Deep velvety twilight-indigo night sky gradient
    const sky = ctx.createLinearGradient(0, 0, 0, view.h);
    sky.addColorStop(0, "#121024");
    sky.addColorStop(0.45, "#201b36");
    sky.addColorStop(0.82, "#2b2342");
    sky.addColorStop(1, "#181426");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, view.w, view.h);

    // 2. Subtle drifting lavender-blue aurora / twilight cloud wisps (properly scaled radial falloff -> zero edge!)
    for (const c of nightSky.clouds) {
      const cx = (c.u - 0.15) * view.w;
      const cy = c.v * view.h;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.06);
      ctx.scale(1, c.ry / c.rx);
      const g = ctx.createRadialGradient(0, 0, 8, 0, 0, c.rx);
      g.addColorStop(0, `rgba(154, 132, 214, ${c.alpha})`);
      g.addColorStop(0.55, `rgba(116, 98, 178, ${(c.alpha * 0.42).toFixed(3)})`);
      g.addColorStop(1, "rgba(116, 98, 178, 0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, c.rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 3. Twinkling stars at fixed positions
    ctx.save();
    for (const s of nightSky.stars) {
      const sx = s.u * view.w;
      const sy = s.v * view.h;
      const tw = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * s.twinkleSpeed + s.phase));
      ctx.globalAlpha = tw;
      ctx.fillStyle = s.tint;
      ctx.beginPath();
      ctx.arc(sx, sy, s.r, 0, Math.PI * 2);
      ctx.fill();

      // Delicate 4-point cross sparkle on brighter stars
      if (s.r > 1.5 && tw > 0.7) {
        const len = s.r * 3.4 * tw;
        ctx.strokeStyle = s.tint;
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(sx - len, sy);
        ctx.lineTo(sx + len, sy);
        ctx.moveTo(sx, sy - len);
        ctx.lineTo(sx, sy + len);
        ctx.stroke();
      }
    }
    ctx.restore();

    // 4. Graceful wishing shooting stars (流星)
    if (nightSky.meteors.length) {
      ctx.save();
      ctx.lineCap = "round";
      for (const m of nightSky.meteors) {
        const p = m.age / m.life;
        const alpha = p < 0.15 ? p / 0.15 : 1 - smoothstep(0.35, 1, p);
        const speed = Math.hypot(m.vx, m.vy) || 1;
        const tx = m.x - (m.vx / speed) * m.len;
        const ty = m.y - (m.vy / speed) * m.len;
        const mg = ctx.createLinearGradient(m.x, m.y, tx, ty);
        mg.addColorStop(0, `rgba(255, 250, 224, ${(alpha * 0.95).toFixed(3)})`);
        mg.addColorStop(0.4, `rgba(218, 214, 255, ${(alpha * 0.45).toFixed(3)})`);
        mg.addColorStop(1, "rgba(218, 214, 255, 0)");
        ctx.strokeStyle = mg;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(m.x, m.y);
        ctx.lineTo(tx, ty);
        ctx.stroke();

        // Bright meteor head star
        ctx.fillStyle = `rgba(255, 253, 240, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(m.x, m.y, 2.3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 5. Luminous Clickable Crescent Moon in stage coordinates
    const { x: mx, y: my } = stageToScreen(nightSky.moonX, nightSky.moonY);
    const mScale = view.scale;
    const moonBreath = 1 + Math.sin(t * 1.1) * 0.04 + nightSky.moonPulse * 0.25;

    ctx.save();
    // Outer dreamy moon halo
    const haloR = 115 * mScale * moonBreath;
    const halo = ctx.createRadialGradient(mx, my, 12 * mScale, mx, my, haloR);
    halo.addColorStop(0, `rgba(255, 244, 206, ${(0.28 + nightSky.moonPulse * 0.22).toFixed(3)})`);
    halo.addColorStop(0.45, `rgba(196, 186, 245, ${(0.12 + nightSky.moonPulse * 0.1).toFixed(3)})`);
    halo.addColorStop(1, "rgba(196, 186, 245, 0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(mx, my, haloR, 0, Math.PI * 2);
    ctx.fill();

    // Expanding wishing halo rings on moon click!
    for (const rp of nightSky.moonRipples) {
      const p = rp.age / rp.life;
      const rr = (26 + p * 86) * mScale;
      ctx.strokeStyle = `rgba(255, 244, 210, ${((1 - p) * 0.55).toFixed(3)})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(mx, my, rr, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Crisp luminous crescent moon (drawn via offscreen clip or clean curved path)
    const mr = 24 * mScale;
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(-0.35);
    ctx.fillStyle = "#fff4d2";
    ctx.shadowColor = "rgba(255, 240, 192, 0.75)";
    ctx.shadowBlur = 16 * mScale;
    ctx.beginPath();
    ctx.arc(0, 0, mr, 0.32 * Math.PI, 1.68 * Math.PI, false);
    ctx.arc(mr * 0.44, 0, mr * 0.84, 1.56 * Math.PI, 0.44 * Math.PI, true);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.restore();

    // 6. Warm Cozy Bedside Night-Light Glow behind the Corgi (harmonizes fur with night!)
    const lampPos = stageToScreen(300, 355);
    const lampR = 290 * view.scale * (1 + Math.sin(t * 0.9) * 0.025);
    const lamp = ctx.createRadialGradient(lampPos.x, lampPos.y, 24 * view.scale, lampPos.x, lampPos.y, lampR);
    lamp.addColorStop(0, "rgba(255, 206, 148, 0.22)");
    lamp.addColorStop(0.5, "rgba(182, 142, 198, 0.10)");
    lamp.addColorStop(1, "rgba(182, 142, 198, 0)");
    ctx.fillStyle = lamp;
    ctx.beginPath();
    ctx.arc(lampPos.x, lampPos.y, lampR, 0, Math.PI * 2);
    ctx.fill();

    // 7. Floating Warm Golden Fireflies / Night-Light Motes (interactive with cursor!)
    ctx.save();
    for (const f of nightSky.fireflies) {
      const glow = 0.28 + 0.72 * (0.5 + 0.5 * Math.sin(t * f.glowSpeed + f.phase));
      const gr = f.r * 5.2;
      const fg = ctx.createRadialGradient(f.x, f.y, 0.5, f.x, f.y, gr);
      fg.addColorStop(0, `rgba(255, 244, 198, ${(glow * 0.92).toFixed(3)})`);
      fg.addColorStop(0.35, `rgba(255, 214, 134, ${(glow * 0.36).toFixed(3)})`);
      fg.addColorStop(1, "rgba(255, 214, 134, 0)");
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.arc(f.x, f.y, gr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function render() {
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.clearRect(0, 0, view.w, view.h);

    // 1. Fixed Enchanting Night-Sky Atmosphere (Moon, Stars, Aurora, Meteors, Fireflies, Night-Light)
    drawNightAtmosphere();

    if (loadedSheets.size < sheetCount) {
      renderHud();
      return;
    }

    ctx.save();
    ctx.translate(view.ox, view.oy);
    ctx.scale(view.scale, view.scale);

    // 2. Corgi behind quilt (upright / tucked / starting roll)
    drawCorgi("behind");

    // 3. Real photorealistic knitted lavender-striped quilt with curved column physics
    drawQuilt();

    // 4. Corgi seamlessly rolled ON TOP of the quilt (r >= 0.28)
    drawCorgi("above");

    // 5. Floating gentle emotion particles
    drawParticles();

    ctx.restore();

    // 6. Subtle cozy warm-moonlight color grading harmonizing photorealistic fur with night sky
    ctx.save();
    ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = "rgba(202, 192, 224, 0.24)";
    ctx.fillRect(0, 0, view.w, view.h);
    ctx.restore();

    // Canvas UI remains visible over the native surface in the simulator and on device.
    renderHud();
  }

  // =========================================================================
  // 12. Main 60fps Loop
  // =========================================================================
  let running = false;
  let disposed = false;
  let frame = null;
  let lastTime = clock();
  function loop() {
    if (!running) return;
    const now = clock();
    const dt = clamp((now - lastTime) / 1000, 0.001, 0.05);
    lastTime = now;
    update(dt, now);
    render();
    frame = canvas.requestAnimationFrame(loop);
  }

  function resume() {
    if (running || disposed) return;
    running = true;
    lastTime = clock();
    frame = canvas.requestAnimationFrame(loop);
  }

  function pause() {
    running = false;
    if (frame !== null) canvas.cancelAnimationFrame(frame);
    frame = null;
    if (activePointer) finishInteraction(true);
    lookUntil = 0;
    rig.followX.snap(0);
    rig.followY.snap(0);
    rig.gazeX.snap(0);
    rig.gazeY.snap(0);
  }

  function dispose() {
    pause();
    disposed = true;
    clearTimeout(sayTimer);
    Object.values(images).forEach(image => { image.onload = null; image.onerror = null; });
  }

  say("正在铺开被窝…", 0);
  for (let index = 1; index <= sheetCount; index++) {
    const image = canvas.createImage();
    images[index] = image;
    image.onload = () => {
      if (disposed) return;
      if (index === 1) {
        try {
          quiltAlphaTop = measureQuiltTop(image);
        } catch {
          quiltAlphaTop = undefined;
        }
      }
      loadedSheets.add(index);
      if (loadedSheets.size === sheetCount) {
        publishUi({ ready: true });
        say("在星空里滑动，柯基会跟着看。也可以摸摸它的头。", 5200);
      }
    };
    const onLoadFailure = () => {
      if (disposed) return;
      console.warn("柯基贴图加载失败", index);
      say("柯基贴图加载失败，请退出后重新扫码。", 0);
    };
    image.onerror = onLoadFailure;
    getSheetPath(index).then(path => {
      if (!disposed) image.src = path;
    }, onLoadFailure);
  }

  return { resize, resume, pause, dispose, reset, touchStart, touchMove, touchEnd, cancelTouch, glanceAtControl };
}

module.exports = { createPetGame };
