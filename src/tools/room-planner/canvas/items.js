// Draws furniture items of a room on the SVG canvas.

import { bbox } from "../geometry.js";
import { el, textColor } from "../svg.js";

export function renderItems(layer, room) {
  layer.innerHTML = "";
  for (const it of room.items) {
    drawItem(layer, it, it.id === room.selectedId);
  }
}

function drawItem(layer, it, selected) {
  const b = bbox(it);
  const g = el("g", { class: "item" + (selected ? " sel" : "") }, layer);
  g.dataset.id = it.id;

  // Rotated body
  const body = el("g", {
    transform: `translate(${it.x},${it.y}) rotate(${it.rot},${it.w / 2},${it.h / 2})`,
  }, g);
  el("rect", {
    class: "body", x: 0, y: 0, width: it.w, height: it.h, rx: 2,
    fill: it.color, "fill-opacity": 0.85, stroke: "rgba(0,0,0,.35)", "stroke-width": 1,
  }, body);

  // Front edge marker (bottom edge before rotation)
  const inset = Math.min(4, it.w / 6);
  el("line", {
    x1: inset, y1: it.h - 2.5, x2: it.w - inset, y2: it.h - 2.5,
    stroke: "rgba(0,0,0,.45)", "stroke-width": 4, "stroke-linecap": "round",
  }, body);

  drawLabel(g, it, b);
}

// Label stays upright and centered, sized to fit the bounding box
function drawLabel(g, it, b) {
  const color = textColor(it.color);
  const fs = Math.max(7, Math.min(
    14,
    Math.min(b.bw, b.bh) / 3.2,
    b.bw / Math.max(2, it.label.length * 1.1),
  ));
  const showDims = b.bh >= fs * 2.6;

  const name = el("text", {
    x: b.cx, y: b.cy + (showDims ? -fs * 0.25 : fs * 0.35),
    "text-anchor": "middle", "font-size": fs, "font-weight": 600, fill: color, "pointer-events": "none",
  }, g);
  name.textContent = it.label;

  if (showDims) {
    const dims = el("text", {
      x: b.cx, y: b.cy + fs * 0.95,
      "text-anchor": "middle", "font-size": fs * 0.72, fill: color, "fill-opacity": 0.8, "pointer-events": "none",
    }, g);
    dims.textContent = `${it.w}×${it.h}` + (it.rot ? ` · ${it.rot}°` : "");
  }
}
