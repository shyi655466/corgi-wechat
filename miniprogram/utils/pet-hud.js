function resetBounds(width, controls) {
  return { x: width - controls.resetRight - 78, y: controls.resetTop, width: 78, height: 36 };
}

function voiceBounds(width, controls) {
  return { x: width - controls.resetRight - 86 - 56, y: controls.resetTop, width: 56, height: 36 };
}

function capsule(ctx, x, y, width, height, radius = height / 2) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function wrap(ctx, text, width) {
  const lines = [""];
  for (const char of text) {
    const slot = lines.length - 1;
    if (lines[slot] && ctx.measureText(lines[slot] + char).width > width) {
      lines.push(char);
    } else {
      lines[slot] += char;
    }
  }
  return lines;
}

function drawButton(ctx, label, { x, y, width, height }) {
  capsule(ctx, x, y, width, height);
  ctx.fillStyle = "rgba(48, 41, 67, .88)";
  ctx.fill();
  ctx.strokeStyle = "rgba(240, 232, 255, .25)";
  ctx.stroke();
  ctx.fillStyle = "#fffdfa";
  ctx.font = "13px sans-serif";
  ctx.fillText(label, x + width / 2, y + height / 2);
}

function drawPetHud(ctx, { view, controls, grab, ui, time, replyOpacity }) {
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 1;

  if (ui.ready) {
    drawButton(ctx, "语音", voiceBounds(view.w, controls));
    drawButton(ctx, "再玩一次", resetBounds(view.w, controls));

    if (ui.hint) {
      const phase = time % 2.4 / 2.4;
      ctx.beginPath();
      ctx.arc(grab.x, grab.y, 14 + 15 * phase, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(181, 155, 211, ${.55 * (1 - phase)})`;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(grab.x, grab.y, 16, 0, Math.PI * 2);
    ctx.fillStyle = ui.dragging ? "#4f3d70" : "#655187";
    ctx.fill();
    ctx.strokeStyle = "#f4eaff";
    ctx.stroke();
    ctx.fillStyle = "#fff";
    for (const offset of [-5.5, 0, 5.5]) {
      ctx.beginPath();
      ctx.arc(grab.x + offset, grab.y, 1.7, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (ui.reply && replyOpacity > 0) {
    ctx.globalAlpha = replyOpacity;
    ctx.font = "13.5px sans-serif";
    const lines = wrap(ctx, ui.reply, view.w - 64);
    const width = Math.max(...lines.map(line => ctx.measureText(line).width)) + 32;
    const height = lines.length * 19 + 14;
    const y = view.h - height - Math.max(16, controls.safeBottom + 10);
    capsule(ctx, (view.w - width) / 2, y, width, height, 18);
    ctx.fillStyle = "rgba(52, 40, 58, .82)";
    ctx.fill();
    ctx.fillStyle = "#fffdfa";
    lines.forEach((line, index) => ctx.fillText(line, view.w / 2, y + 16.5 + index * 19));
  }

  ctx.restore();
}

module.exports = { drawPetHud, resetBounds, voiceBounds };
