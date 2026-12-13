// Sets up the SVG canvas: layers, rendering and drag-to-move.

import { PAD, SNAP } from "../config.js";
import { bbox } from "../geometry.js";
import { subscribe, activeRoom, select, getSelected, setPosition } from "../store.js";
import { el, svgPoint } from "../svg.js";
import { drawGrid } from "./grid.js";
import { renderItems } from "./items.js";

export function initCanvas(svg) {
  const gridLayer = el("g", {}, svg);
  const itemLayer = el("g", {}, svg);

  // Grid only depends on which room is shown and its size
  let gridKey = "";

  subscribe(() => {
    const room = activeRoom();
    const key = `${room.id}:${room.w}x${room.h}`;
    if (key !== gridKey) {
      gridKey = key;
      svg.setAttribute("viewBox", `${-PAD} ${-PAD} ${room.w + PAD * 2} ${room.h + PAD * 2}`);
      drawGrid(gridLayer, room);
    }
    renderItems(itemLayer, room);
  });

  initDrag(svg);
}

function initDrag(svg) {
  let drag = null;

  svg.addEventListener("pointerdown", (e) => {
    const g = e.target.closest(".item");
    if (!g) {
      select(null);
      return;
    }
    select(+g.dataset.id);
    const p = svgPoint(svg, e);
    const b = bbox(getSelected());
    drag = { dx: p.x - b.left, dy: p.y - b.top };
    try { svg.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  });

  svg.addEventListener("pointermove", (e) => {
    if (!drag || !getSelected()) return;
    const p = svgPoint(svg, e);
    setPosition(
      Math.round((p.x - drag.dx) / SNAP) * SNAP,
      Math.round((p.y - drag.dy) / SNAP) * SNAP,
    );
  });

  const endDrag = () => (drag = null);
  svg.addEventListener("pointerup", endDrag);
  svg.addEventListener("pointercancel", endDrag);
}
