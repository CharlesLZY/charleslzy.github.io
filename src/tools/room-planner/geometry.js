// Geometry helpers for furniture items.
//
// Item model:
//   x, y  top-left of the UNROTATED rect (cm)
//   w, h  size (cm)
//   rot   clockwise degrees around the rect center

export function normAngle(a) {
  return ((a % 360) + 360) % 360;
}

export function center(it) {
  return { cx: it.x + it.w / 2, cy: it.y + it.h / 2 };
}

// Axis-aligned bounding box of the rotated rect
export function bbox(it) {
  const t = (it.rot * Math.PI) / 180;
  const c = Math.abs(Math.cos(t));
  const s = Math.abs(Math.sin(t));
  const bw = it.w * c + it.h * s;
  const bh = it.w * s + it.h * c;
  const { cx, cy } = center(it);
  return { left: cx - bw / 2, top: cy - bh / 2, bw, bh, cx, cy };
}

// Move the item so its bounding box starts at (left, top)
export function setLeftTop(it, left, top) {
  const b = bbox(it);
  it.x += left - b.left;
  it.y += top - b.top;
}

// Change a dimension while keeping the item centered in place
export function resizeKeepCenter(it, key, value) {
  const { cx, cy } = center(it);
  it[key] = value;
  it.x = cx - it.w / 2;
  it.y = cy - it.h / 2;
}

// Keep the rotated outline inside the room (room = { w, h })
export function clampToRoom(it, room) {
  const b = bbox(it);
  const cx = b.bw >= room.w ? room.w / 2 : clamp(b.cx, b.bw / 2, room.w - b.bw / 2);
  const cy = b.bh >= room.h ? room.h / 2 : clamp(b.cy, b.bh / 2, room.h - b.bh / 2);
  it.x = cx - it.w / 2;
  it.y = cy - it.h / 2;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}
