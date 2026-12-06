const scene = document.querySelector("#scene");
const pet = document.querySelector("#pet");
const quilt = document.querySelector("#quilt");
const grab = document.querySelector("#grab");
const reset = document.querySelector("#reset");
const fullscreen = document.querySelector("#fullscreen");
const response = document.querySelector("#response");
const effects = document.querySelector("#effects");
const petHint = document.querySelector("#pet-hint");
const quiltHint = document.querySelector("#quilt-hint");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const poses = ["rest", "alert", "lean", "belly"];
const reactions = [
  "它探出头，等你摸一摸。",
  "耳朵竖起来了！再摸一下。",
  "它把头凑过来了。再摸一下。",
  "它翻了个身，把肚皮露给你。"
];
const coverInstruction = "被子盖好啦。点点耳朵，叫醒它。";
const coverTravel = Number(getComputedStyle(scene).getPropertyValue("--quilt-travel"));
const snapThreshold = 0.68;
const dogMotion = createDogMotion(scene, reducedMotion);
const quiltMotion = createQuiltMotion(quilt, coverTravel, reducedMotion);
let poseIndex = 0;
let covered = false;
let idleTimer;
let drag;
let queuedPats = 0;
let activePat;

function say(line) {
  if (response.textContent !== line) response.textContent = line;
}

function showPose(index) {
  poseIndex = index;
  scene.dataset.pose = poses[index];
  say(reactions[index]);
}

function setLift(lift) {
  scene.style.setProperty("--lift", lift);
  quiltMotion.setLift(lift, Boolean(drag));
}

function setCovered(next, animateDog = true) {
  clearTimeout(idleTimer);
  covered = next;
  setLift(Number(covered));
  scene.dataset.covered = String(covered);
  pet.setAttribute("aria-label", covered ? "点点耳朵叫醒柯基" : "摸摸柯基的头");
  grab.setAttribute("aria-label", covered ? "向下拖被角掀开被子" : "向上拖被角盖被子");
  petHint.textContent = covered ? "点点耳朵叫醒它" : "连点三下头顶";
  quiltHint.textContent = covered ? "向下拖紫色被角" : "向上拖紫色被角";
  showPose(0);
  if (covered) say(coverInstruction);
  if (animateDog) {
    queuedPats = 0;
    activePat = undefined;
    dogMotion.play(covered ? "covered" : "rest");
  }
}

function scheduleRelax() {
  clearTimeout(idleTimer);
  if (!activePat && !drag && (poseIndex === 1 || poseIndex === 2)) {
    idleTimer = setTimeout(() => {
      showPose(0);
      dogMotion.play("rest");
    }, 4200);
  }
}

function showTouch(event) {
  if (reducedMotion.matches) return;
  const bounds = scene.getBoundingClientRect();
  const target = pet.getBoundingClientRect();
  const x = event.detail ? event.clientX : target.left + target.width / 2;
  const y = event.detail ? event.clientY : target.top + target.height / 2;
  const effect = document.createElement("span");
  effect.className = "tap-ring";
  effect.style.left = `${x - bounds.left}px`;
  effect.style.top = `${y - bounds.top}px`;
  effects.append(effect);
  effect.animate([{ scale: .48, opacity: .8 }, { scale: 1.55, opacity: 0 }],
    { duration: 270, easing: "ease-out" }).finished.then(
    () => effect.remove(),
    () => effect.remove()
  );
}

async function playNextPat() {
  if (activePat || drag || queuedPats === 0) return;
  queuedPats--;
  const waking = covered;
  if (waking) setCovered(false, false);
  const rising = poseIndex === 3;
  showPose(rising ? 1 : poseIndex + 1);
  const destination = poses[poseIndex];
  const sequence = waking ? "wake" : rising ? "rise" : destination;
  const turning = destination === "belly" && !reducedMotion.matches;
  if (turning) say("它收起爪子，往旁边翻。");
  const motion = dogMotion.play(destination, sequence);
  activePat = motion;
  await motion;
  if (activePat !== motion) return;
  activePat = undefined;
  if (turning && !drag) say(reactions[poseIndex]);
  if (queuedPats && !drag) playNextPat();
  else scheduleRelax();
}

pet.addEventListener("click", event => {
  if (drag) return;
  clearTimeout(idleTimer);
  showTouch(event);
  queuedPats = Math.min(2, queuedPats + 1);
  playNextPat();
});

function moveQuilt(event) {
  const distance = (drag.startY - event.clientY) / drag.travel;
  drag.lift = Math.min(1, Math.max(0, drag.initialLift + distance));
  setLift(drag.lift);

  if (covered) {
    say(drag.lift <= 1 - snapThreshold ? "松手掀开被子。" : "往下拖，掀开被子。");
  } else {
    say(drag.lift >= snapThreshold ? "松手盖好被子。" : "把被角拖到它下巴边。");
  }
}

function finishDrag(commit) {
  const { pointerId, lift } = drag;
  drag = undefined;
  scene.dataset.dragging = "false";
  if (grab.hasPointerCapture(pointerId)) grab.releasePointerCapture(pointerId);

  const willCover = covered ? lift > 1 - snapThreshold : lift >= snapThreshold;
  if (commit && willCover !== covered) {
    setCovered(willCover);
  } else {
    setLift(Number(covered));
    say(covered ? coverInstruction : reactions[poseIndex]);
    scheduleRelax();
  }
}

grab.addEventListener("pointerdown", event => {
  if (event.button !== 0 || drag) return;
  clearTimeout(idleTimer);
  queuedPats = 0;
  drag = {
    pointerId: event.pointerId,
    startY: event.clientY,
    travel: quilt.getBoundingClientRect().height * coverTravel,
    initialLift: Number(covered),
    lift: Number(covered)
  };
  grab.setPointerCapture(event.pointerId);
  scene.dataset.dragging = "true";
});

grab.addEventListener("pointermove", event => {
  if (drag?.pointerId === event.pointerId) moveQuilt(event);
});

grab.addEventListener("pointerup", event => {
  if (drag?.pointerId !== event.pointerId) return;
  moveQuilt(event);
  finishDrag(true);
});

function cancelDrag(event) {
  if (drag?.pointerId === event.pointerId) finishDrag(false);
}

grab.addEventListener("pointercancel", cancelDrag);
grab.addEventListener("lostpointercapture", cancelDrag);
grab.addEventListener("click", event => {
  // A native keyboard click is the equivalent of completing a drag.
  if (event.detail === 0 && !drag) setCovered(!covered);
});

reset.addEventListener("click", () => {
  if (drag) finishDrag(false);
  effects.replaceChildren();
  setCovered(false);
});

if (document.fullscreenEnabled) {
  fullscreen.hidden = false;
  fullscreen.addEventListener("click", async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen({ navigationUI: "hide" });
      }
    } catch {
      say("当前浏览器暂时无法切换全屏。");
    }
  });

  document.addEventListener("fullscreenchange", () => {
    const active = Boolean(document.fullscreenElement);
    fullscreen.setAttribute("aria-pressed", String(active));
    fullscreen.textContent = active ? "退出全屏" : "全屏";
  });
}
