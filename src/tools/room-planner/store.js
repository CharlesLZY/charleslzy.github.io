// Single source of truth for the app state.
// UI code reads state through the getters and changes it through the actions below;
// every action ends with emit() so subscribers re-render.
//
// Each room is fully independent: its own size, items, selection and id counter.
// All item actions apply to the active room only.

import { ROOMS, SNAP } from "./config.js";
import { bbox, setLeftTop, clampToRoom, resizeKeepCenter, normAngle } from "./geometry.js";

export const state = {
  activeRoomId: ROOMS[0].id,
  rooms: {}, // id -> { id, name, w, h, items, selectedId, nextId }
};

const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit() {
  listeners.forEach((fn) => fn(state));
}

// ---------- Getters ----------

export function activeRoom() {
  return state.rooms[state.activeRoomId];
}

// Rooms in tab order
export function roomList() {
  return ROOMS.map((def) => state.rooms[def.id]);
}

export function getSelected() {
  const room = activeRoom();
  return room.items.find((i) => i.id === room.selectedId) || null;
}

function roomDef(room) {
  return ROOMS.find((def) => def.id === room.id);
}

export function hasPresets(room = activeRoom()) {
  return roomDef(room).presets.length > 0;
}

// ---------- Rooms ----------

// Build all rooms from config. A room found in `saved` (see snapshot()) is restored from it,
// any other room starts from its presets.
export function initStore(saved = null) {
  for (const def of ROOMS) {
    const room = { id: def.id, name: def.name, w: def.w, h: def.h, items: [], selectedId: null, nextId: 1 };
    state.rooms[def.id] = room;
    const savedRoom = saved?.rooms?.[def.id];
    if (!(savedRoom && restoreRoom(room, savedRoom))) loadPresets(room);
  }
  if (saved && state.rooms[saved.activeRoomId]) state.activeRoomId = saved.activeRoomId;
  emit();
}

// Plain data to persist. Selection is not saved.
export function snapshot() {
  const rooms = {};
  for (const room of roomList()) {
    rooms[room.id] = {
      w: room.w,
      h: room.h,
      nextId: room.nextId,
      items: room.items.map(({ id, label, w, h, rot, color, x, y }) => ({ id, label, w, h, rot, color, x, y })),
    };
  }
  return { version: 1, activeRoomId: state.activeRoomId, rooms };
}

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

function isValidItem(it) {
  return it && isNum(it.id) && isNum(it.x) && isNum(it.y) && isNum(it.rot)
    && isNum(it.w) && it.w > 0 && isNum(it.h) && it.h > 0
    && typeof it.label === "string"
    && typeof it.color === "string" && /^#[0-9a-f]{6}$/i.test(it.color);
}

// Returns false if the saved room data is unusable
function restoreRoom(room, saved) {
  if (!isNum(saved.w) || !isNum(saved.h) || saved.w <= 0 || saved.h <= 0 || !Array.isArray(saved.items)) {
    return false;
  }
  room.w = saved.w;
  room.h = saved.h;
  room.items = saved.items.filter(isValidItem).map((it) => ({ ...it, rot: normAngle(it.rot) }));
  room.items.forEach((it) => clampToRoom(it, room));
  const maxId = room.items.reduce((m, it) => Math.max(m, it.id), 0);
  room.nextId = Math.max(isNum(saved.nextId) ? saved.nextId : 1, maxId + 1);
  return true;
}

// Restore a room's default size and preset furniture
function loadPresets(room) {
  const def = roomDef(room);
  room.w = def.w;
  room.h = def.h;
  room.nextId = 1;
  room.selectedId = null;
  room.items = def.presets.map((p) => {
    const it = createItem(room, p);
    setLeftTop(it, p.left, p.top);
    clampToRoom(it, room);
    return it;
  });
}

export function switchRoom(id) {
  if (!state.rooms[id] || id === state.activeRoomId) return;
  state.activeRoomId = id;
  emit();
}

export function setRoomSize(w, h) {
  const room = activeRoom();
  if (w > 0) room.w = w;
  if (h > 0) room.h = h;
  room.items.forEach((it) => clampToRoom(it, room));
  emit();
}

export function resetActiveRoom() {
  loadPresets(activeRoom());
  emit();
}

// ---------- Item creation ----------

function createItem(room, { label, w, h, rot = 0, color }) {
  return { id: room.nextId++, label, w, h, rot, color, x: 0, y: 0 };
}

export function addItem({ label, w, h, color }) {
  const room = activeRoom();
  w = Math.min(room.w, Math.max(1, w || 0));
  h = Math.min(room.h, Math.max(1, h || 0));
  const it = createItem(room, { label, w, h, color });
  // place at room center, snapped to grid
  it.x = Math.round((room.w - w) / 2 / SNAP) * SNAP;
  it.y = Math.round((room.h - h) / 2 / SNAP) * SNAP;
  clampToRoom(it, room);
  room.items.push(it);
  room.selectedId = it.id;
  emit();
}

// ---------- Selection ----------

export function select(id) {
  const room = activeRoom();
  room.selectedId = id;
  const it = getSelected();
  if (it) {
    // bring to front
    room.items = room.items.filter((i) => i !== it);
    room.items.push(it);
  }
  emit();
}

// ---------- Edits on the selected item ----------

// Run fn on the selected item, keep it inside the room, then re-render
function updateSelected(fn) {
  const it = getSelected();
  if (!it) return;
  fn(it);
  clampToRoom(it, activeRoom());
  emit();
}

export function setLabel(label) {
  updateSelected((it) => (it.label = label));
}

export function setColor(color) {
  updateSelected((it) => (it.color = color));
}

export function setSize(key, value) {
  if (!(value > 0)) return;
  updateSelected((it) => resizeKeepCenter(it, key, value));
}

export function setPosition(left, top) {
  updateSelected((it) => {
    const b = bbox(it);
    setLeftTop(it, left ?? b.left, top ?? b.top);
  });
}

export function nudge(dx, dy) {
  updateSelected((it) => {
    it.x += dx;
    it.y += dy;
  });
}

export function setRotation(deg) {
  updateSelected((it) => (it.rot = normAngle(deg)));
}

// Positive delta = clockwise
export function rotateBy(delta) {
  updateSelected((it) => (it.rot = normAngle(it.rot + delta)));
}

export function duplicateSelected() {
  const room = activeRoom();
  const it = getSelected();
  if (!it) return;
  const copy = { ...it, id: room.nextId++, x: it.x + 20, y: it.y + 20 };
  clampToRoom(copy, room);
  room.items.push(copy);
  room.selectedId = copy.id;
  emit();
}

export function deleteSelected() {
  const room = activeRoom();
  room.items = room.items.filter((i) => i.id !== room.selectedId);
  room.selectedId = null;
  emit();
}
