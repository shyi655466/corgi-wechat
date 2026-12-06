const dogPoses = {
  rest:    { sprite: "rest", move: [0, 0, 0, 1, 1] },
  alert:   { sprite: "alert", move: [0, -2.4, -1, 1, 1] },
  lean:    { sprite: "alert", move: [2.2, -5.8, 4, 1.055, 1.025] },
  belly:   { sprite: "belly", move: [-17, 19, -3, 1, 1] },
  covered: { sprite: "rest", move: [-2, 12, -4, 1, 1] }
};

const dogSequences = {
  alert: {
    duration: 300,
    path: [[.19, [-.4, .9, 1.5, 1.004, .987]], [.55, [.3, -4.1, -2, .997, 1.021]],
      [.8, [-.2, -1.8, -.7, 1.003, .995]]],
    cuts: [[.46, "alert"]]
  },
  lean: {
    duration: 390,
    path: [[.16, [-.5, -1.5, -2.2, .993, .998]], [.68, [3.2, -7, 5.4, 1.076, 1.035]]],
    cuts: []
  },
  belly: {
    duration: 850,
    path: [[.17, [4.5, -2, 7, 1.022, .987]], [.37, [-5.4, 6.5, -9, 1.015, 1]],
      [.61, [-13.4, 15.7, -6.8, 1.012, 1]], [.81, [-18.2, 21.8, -2, 1.035, .972]],
      [.93, [-16.7, 18.3, -3.3, .997, 1.008]]],
    cuts: [[.34, "rollIn"], [.54, "rollSide"], [.79, "belly"]]
  },
  rise: {
    duration: 690,
    path: [[.24, [-14, 17, -6, .995, 1]], [.54, [-6, 8, -8, 1.005, 1]],
      [.83, [.8, -4.2, -2.5, .997, 1.02]]],
    cuts: [[.2, "rollSide"], [.43, "rollIn"], [.73, "alert"]]
  },
  wake: {
    duration: 465,
    path: [[.22, [-2, 13.5, -4.3, 1.01, .987]], [.69, [.5, -4.4, -1.1, .997, 1.021]]],
    cuts: [[.57, "alert"]]
  },
  covered: {
    duration: 470,
    path: [[.62, [-2.5, 13.6, -4.5, .993, .983]]],
    cuts: [[.34, "rest"]]
  },
  rest: {
    duration: 435,
    path: [],
    cuts: [[.47, "rest"]]
  }
};

function interpolateMove(frames, time) {
  const rightIndex = frames.findIndex(([offset]) => offset >= time);
  if (rightIndex <= 0) return frames[0][1];

  const [start, from] = frames[rightIndex - 1];
  const [end, to] = frames[rightIndex];
  const previous = frames[rightIndex - 2];
  const next = frames[rightIndex + 1];
  const duration = end - start;
  const t = (time - start) / duration;
  const t2 = t * t;
  const t3 = t2 * t;

  return from.map((value, index) => {
    const outSlope = previous ? (to[index] - previous[1][index]) / (end - previous[0]) : 0;
    const inSlope = next ? (next[1][index] - value) / (next[0] - start) : 0;
    return (2 * t3 - 3 * t2 + 1) * value + (t3 - 2 * t2 + t) * duration * outSlope
      + (-2 * t3 + 3 * t2) * to[index] + (t3 - t2) * duration * inSlope;
  });
}

function createDogMotion(scene, reducedMotion) {
  const actor = scene.querySelector("#dog-motion");
  const shadow = scene.querySelector(".roll-shadow");
  let move = dogPoses.rest.move;
  let above = false;
  let frame;
  let complete;

  function render(nextMove, nextSprite, nextAbove) {
    const [x, y, angle, width, height] = nextMove;
    actor.style.transform = `translate(${x}%, ${y}%) rotate(${angle}deg) scale(${width}, ${height})`;
    if (nextSprite !== actor.dataset.frame) actor.dataset.frame = nextSprite;
    if (nextAbove) shadow.style.top = `${58 + .69 * y}%`;
    if (nextAbove !== above) scene.dataset.actor = nextAbove ? "above" : "behind";
    move = nextMove;
    above = nextAbove;
  }

  function play(destination, sequence = destination, immediate = false) {
    if (complete) {
      cancelAnimationFrame(frame);
      complete(false);
      complete = undefined;
    }

    const target = dogPoses[destination];
    const finalAbove = destination === "belly";
    if (immediate || reducedMotion.matches) {
      render(target.move, target.sprite, finalAbove);
      scene.dataset.moving = "false";
      return Promise.resolve(true);
    }

    const fromSprite = actor.dataset.frame;
    const fromAbove = above;
    const track = dogSequences[sequence];
    const positions = [[0, move], ...track.path, [1, target.move]];
    const startedAt = performance.now();
    scene.dataset.moving = "true";

    return new Promise(resolve => {
      complete = resolve;
      function tick(now) {
        const progress = Math.max(0, Math.min(1, (now - startedAt) / track.duration));
        if (progress >= 1) {
          render(target.move, target.sprite, finalAbove);
          scene.dataset.moving = "false";
          complete = undefined;
          resolve(true);
          return;
        }

        let sprite = fromSprite;
        for (const [offset, next] of track.cuts) {
          if (progress < offset) break;
          sprite = next;
        }
        const inFront = finalAbove ? fromAbove || progress > .29 : fromAbove && progress < .47;
        render(interpolateMove(positions, progress), sprite, inFront);
        frame = requestAnimationFrame(tick);
      }
      frame = requestAnimationFrame(tick);
    });
  }

  return { play };
}

function createQuiltMotion(quilt, travel, reducedMotion) {
  const fallback = quilt.querySelector(".quilt-art");
  const canvas = quilt.querySelector(".quilt-cloth");
  const context = canvas.getContext("2d");
  const texture = new Image();
  const bands = 30;
  const source = { x: 607, y: 800, width: 646, height: 408 };
  let ready = false;
  let lift = 0;
  let target = 0;
  let trailing = 0;
  let liftSpeed = 0;
  let trailingSpeed = 0;
  let held = false;
  let pixelHeight = 0;
  let frame;
  let lastTime = 0;

  function draw() {
    const { width, height } = canvas;
    if (!width || !height) return;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, width, height);
    const originalBand = pixelHeight / bands;
    const sourceBand = source.height / bands;
    const range = pixelHeight * travel;

    for (let index = 0; index < bands; index++) {
      const top = index / bands;
      const bottom = (index + 1) / bands;
      const position = (t, amount) => height - pixelHeight * (1 - t) - range * amount * (1 - t) ** 1.4;
      const leftTop = position(top, trailing);
      const rightTop = position(top, lift);
      const bandHeight = (position(bottom, trailing) - leftTop
        + position(bottom, lift) - rightTop) / 2;
      const overlap = index < bands - 1 ? 1.2 : 0;
      context.setTransform(1, (rightTop - leftTop) / width, 0, (bandHeight + overlap) / originalBand, 0, leftTop);
      context.drawImage(texture, source.x, source.y + index * sourceBand, source.width, sourceBand,
        0, 0, width, originalBand);
    }
  }

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    const density = Math.min(window.devicePixelRatio || 1, 1.65);
    canvas.width = Math.max(1, Math.round(bounds.width * density));
    canvas.height = Math.max(1, Math.round(bounds.height * density));
    pixelHeight = quilt.getBoundingClientRect().height * density;
    draw();
  }

  function spring(now) {
    const dt = lastTime ? Math.min((now - lastTime) / 1000, .027) : 1 / 60;
    lastTime = now;
    const stiffness = held ? 285 : 195;
    const damping = held ? 29 : 20;
    if (held) {
      lift = target;
      liftSpeed = 0;
    } else {
      liftSpeed += ((target - lift) * stiffness - liftSpeed * damping) * dt;
      lift += liftSpeed * dt;
    }
    trailingSpeed += ((target - trailing) * stiffness - trailingSpeed * damping) * dt;
    trailing += trailingSpeed * dt;

    if (Math.abs(target - lift) < .002 && Math.abs(target - trailing) < .002
        && Math.abs(liftSpeed) < .016 && Math.abs(trailingSpeed) < .016) {
      lift = trailing = target;
      liftSpeed = trailingSpeed = 0;
      frame = undefined;
      lastTime = 0;
      draw();
      return;
    }
    draw();
    frame = requestAnimationFrame(spring);
  }

  function setLift(next, isHeld = false) {
    target = next;
    held = isHeld;
    if (!ready) return;
    if (reducedMotion.matches) {
      cancelAnimationFrame(frame);
      frame = undefined;
      lastTime = 0;
      lift = trailing = target;
      liftSpeed = trailingSpeed = 0;
      draw();
      return;
    }
    if (frame === undefined) frame = requestAnimationFrame(spring);
  }

  if (context) {
    const background = getComputedStyle(fallback).backgroundImage;
    const url = background.match(/^url\(["']?(.*?)["']?\)$/)?.[1];
    if (url) {
      texture.addEventListener("load", () => {
        ready = true;
        lift = trailing = target;
        canvas.hidden = false;
        resize();
        quilt.dataset.cloth = "ready";
        new ResizeObserver(resize).observe(quilt);
      }, { once: true });
      texture.src = url;
    }
  }

  return { setLift };
}
