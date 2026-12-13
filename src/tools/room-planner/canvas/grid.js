// Room background: floor, grid lines, rulers and walls.
// Redrawn only when the active room or its size changes.

import { el } from "../svg.js";

const MINOR = 10;  // cm
const MID = 50;    // cm
const MAJOR = 100; // cm

function lineStyle(v) {
  if (v % MAJOR === 0) return { stroke: "#5c5c5c", "stroke-width": 1 };
  if (v % MID === 0) return { stroke: "#474747", "stroke-width": 0.6 };
  return { stroke: "#3b3b3b", "stroke-width": 0.6 };
}

function label(parent, x, y, text, anchor) {
  const t = el("text", { x, y, "text-anchor": anchor, "font-size": 11, fill: "#8a8a8a", "font-family": "Fredoka, sans-serif" }, parent);
  t.textContent = text;
}

export function drawGrid(layer, room) {
  const { w, h } = room;
  layer.innerHTML = "";

  el("rect", { x: 0, y: 0, width: w, height: h, fill: "#303030" }, layer);

  // Vertical lines + top ruler
  for (let x = 0; x <= w; x += MINOR) {
    el("line", { x1: x, y1: 0, x2: x, y2: h, ...lineStyle(x) }, layer);
    if (x % MAJOR === 0) label(layer, x, -8, x, "middle");
  }
  if (w % MAJOR !== 0) label(layer, w, -8, w, "middle");

  // Horizontal lines + left ruler
  for (let y = 0; y <= h; y += MINOR) {
    el("line", { x1: 0, y1: y, x2: w, y2: y, ...lineStyle(y) }, layer);
    if (y % MAJOR === 0) label(layer, -8, y + 4, y, "end");
  }
  if (h % MAJOR !== 0) label(layer, -8, h + 4, h, "end");

  // Walls
  el("rect", { x: 0, y: 0, width: w, height: h, fill: "none", stroke: "#d4d4d4", "stroke-width": 3 }, layer);

  const caption = el("text", {
    x: w / 2, y: h + 26, "text-anchor": "middle", "font-size": 12, fill: "#9a9a9a", "font-family": "Fredoka, sans-serif",
  }, layer);
  caption.textContent = `${room.name} · ${w / 100} m × ${h / 100} m`;
}
