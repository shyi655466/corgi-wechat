"use strict";

// Iris centers in the original sprite sheet, before the body is deformed.
const eyeCenters = {
  rest: [[264, 231], [364, 233]],
  alert: [[870, 216], [975, 217]]
};

const radiusX = 24;
const radiusY = 18;
const width = 2 * radiusX + 1;
const height = 2 * radiusY + 1;
const weights = Float32Array.from({ length: width * height }, (_, index) => {
  const x = (index % width - radiusX) / radiusX;
  const y = (Math.floor(index / width) - radiusY) / radiusY;
  const weight = Math.max(0, 1 - x * x - y * y);
  return weight * weight;
});

function moveIris(patch, dx, dy) {
  const { original, frame } = patch;
  for (let index = 0; index < weights.length; index++) {
    const weight = weights[index];
    if (weight === 0) continue;

    // Inverse sampling moves the iris and its reflection with a fixed patch boundary.
    const x = index % width - dx * weight;
    const y = Math.floor(index / width) - dy * weight;
    const left = Math.floor(x);
    const top = Math.floor(y);
    const fx = x - left;
    const fy = y - top;
    const source = (top * width + left) * 4;
    const dest = index * 4;
    for (let channel = 0; channel < 4; channel++) {
      const start = source + channel;
      const above = original[start] * (1 - fx) + original[start + 4] * fx;
      const below = original[start + width * 4] * (1 - fx) + original[start + (width + 1) * 4] * fx;
      frame.data[dest + channel] = above * (1 - fy) + below * fy;
    }
  }
}

function createEyeTexture(key, image, sprite, createSurface) {
  const centers = eyeCenters[key];
  if (!centers) return null;

  try {
    const texture = createSurface(sprite.sw, sprite.sh);
    const context = texture?.getContext("2d");
    if (typeof context?.putImageData !== "function") return null;
    context.drawImage(image, sprite.sx, sprite.sy, sprite.sw, sprite.sh, 0, 0, sprite.sw, sprite.sh);
    const patches = centers.map(([x, y]) => {
      const left = x - sprite.sx - radiusX;
      const top = y - sprite.sy - radiusY;
      const frame = context.getImageData(left, top, width, height);
      return { left, top, frame, original: frame.data.slice() };
    });

    let lastX = 0;
    let lastY = 0;
    return {
      draw(dx, dy) {
        if (dx !== lastX || dy !== lastY) {
          try {
            for (const patch of patches) {
              moveIris(patch, dx, dy);
              context.putImageData(patch.frame, patch.left, patch.top);
            }
          } catch {
            return null;
          }
          lastX = dx;
          lastY = dy;
        }
        return texture;
      }
    };
  } catch {
    return null;
  }
}

module.exports = { createEyeTexture };
