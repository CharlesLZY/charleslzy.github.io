// Sidebar: room tabs, room size, add form, edit panel and item list.

import { SNAP } from "./config.js";
import { bbox } from "./geometry.js";
import * as store from "./store.js";

const $ = (id) => document.getElementById(id);

// Write a value into an input unless the user is currently typing in it
function setField(input, value) {
  if (document.activeElement !== input) input.value = value;
}

export function initSidebar() {
  initTabs();
  initRoomSize();
  initAddForm();
  initEditPanel();
  initResetButton();
  store.subscribe(renderList);
}

// ---------- Room tabs ----------

function initTabs() {
  const nav = $("tabs");
  store.subscribe((state) => {
    nav.innerHTML = "";
    for (const room of store.roomList()) {
      const btn = document.createElement("button");
      btn.className = "tab" + (room.id === state.activeRoomId ? " active" : "");
      btn.textContent = room.name;
      btn.onclick = () => store.switchRoom(room.id);
      nav.appendChild(btn);
    }
  });
}

// ---------- Room size ----------

// Shown as text; the editor only opens via "修改尺寸" and only applies on "确定",
// so it can't be mistaken for the add-rectangle size fields.
function initRoomSize() {
  const text = $("roomSizeText");
  const editBtn = $("roomSizeEditBtn");
  const editor = $("roomSizeEditor");
  const w = $("roomW");
  const h = $("roomH");
  let editingRoomId = null;

  const open = () => {
    const room = store.activeRoom();
    editingRoomId = room.id;
    w.value = room.w;
    h.value = room.h;
    editor.classList.add("visible");
    editBtn.hidden = true;
    w.focus();
    w.select();
  };

  const close = () => {
    editingRoomId = null;
    editor.classList.remove("visible");
    editBtn.hidden = false;
  };

  const save = () => {
    const room = store.activeRoom();
    const nw = +w.value > 0 ? Math.max(50, +w.value) : room.w;
    const nh = +h.value > 0 ? Math.max(50, +h.value) : room.h;
    close();
    store.setRoomSize(nw, nh);
  };

  editBtn.onclick = open;
  $("roomSizeSave").onclick = save;
  $("roomSizeCancel").onclick = close;
  [w, h].forEach((input) =>
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") save();
      if (e.key === "Escape") close();
    }),
  );

  store.subscribe((state) => {
    const room = store.activeRoom();
    text.textContent = `${room.name} ${room.w} × ${room.h} cm`;
    $("roomInfo").textContent = `小格 10cm · 粗线 1m · 拖动吸附 ${SNAP}cm`;
    // Switching tabs cancels an open edit
    if (editingRoomId && editingRoomId !== state.activeRoomId) close();
  });
}

// ---------- Add form ----------

function initAddForm() {
  $("addBtn").onclick = () => {
    store.addItem({
      label: $("newLabel").value.trim(),
      w: +$("newW").value,
      h: +$("newH").value,
      color: $("newColor").value,
    });
  };
}

// ---------- Edit panel ----------

const hasValue = (input) => input.value !== "";

function initEditPanel() {
  const f = {
    label: $("eLabel"), w: $("eW"), h: $("eH"),
    x: $("eX"), y: $("eY"), rot: $("eRot"), color: $("eColor"),
  };

  f.label.oninput = () => store.setLabel(f.label.value);
  f.color.oninput = () => store.setColor(f.color.value);
  f.w.oninput = () => store.setSize("w", +f.w.value);
  f.h.oninput = () => store.setSize("h", +f.h.value);
  f.x.oninput = () => hasValue(f.x) && store.setPosition(+f.x.value, null);
  f.y.oninput = () => hasValue(f.y) && store.setPosition(null, +f.y.value);
  f.rot.oninput = () => hasValue(f.rot) && store.setRotation(+f.rot.value);

  $("rotLeftBtn").onclick = () => store.rotateBy(-90);
  $("rotRightBtn").onclick = () => store.rotateBy(90);
  $("dupBtn").onclick = store.duplicateSelected;
  $("delBtn").onclick = store.deleteSelected;

  // When a field loses focus, show the real (possibly clamped) value
  const sync = () => fillEditPanel(f);
  Object.values(f).forEach((input) => input.addEventListener("blur", sync));
  store.subscribe(sync);
}

function fillEditPanel(f) {
  const it = store.getSelected();
  $("editPanel").classList.toggle("visible", !!it);
  if (!it) return;

  const b = bbox(it);
  const values = {
    label: it.label, w: it.w, h: it.h,
    x: Math.round(b.left), y: Math.round(b.top),
    rot: it.rot, color: it.color,
  };
  for (const k in f) setField(f[k], values[k]);
}

// ---------- Reset ----------

function initResetButton() {
  const btn = $("resetBtn");

  btn.onclick = () => {
    const room = store.activeRoom();
    const msg = store.hasPresets()
      ? `把${room.name}恢复到预设布置？当前布置会丢失。`
      : `清空${room.name}的所有物品？`;
    if (room.items.length === 0 || confirm(msg)) store.resetActiveRoom();
  };

  store.subscribe(() => {
    btn.textContent = store.hasPresets() ? "恢复预设" : "清空房间";
  });
}

// ---------- Item list ----------

function renderList() {
  const room = store.activeRoom();
  const ul = $("list");
  $("listTitle").textContent = `${room.name}里的物品`;
  ul.innerHTML = "";

  if (!room.items.length) {
    ul.innerHTML = '<li class="empty">还没有物品</li>';
    return;
  }

  // Keep a stable order (by id) so the list doesn't jump when items are brought to front
  const sorted = [...room.items].sort((a, b) => a.id - b.id);
  for (const it of sorted) {
    const li = document.createElement("li");
    if (it.id === room.selectedId) li.className = "sel";

    const swatch = document.createElement("span");
    swatch.className = "swatch";
    swatch.style.background = it.color;

    const name = document.createElement("span");
    name.textContent = it.label || "(无标签)";

    const dim = document.createElement("span");
    dim.className = "dim";
    dim.textContent = `${it.w}×${it.h}`;

    li.append(swatch, name, dim);
    li.onclick = () => store.select(it.id);
    ul.appendChild(li);
  }
}
