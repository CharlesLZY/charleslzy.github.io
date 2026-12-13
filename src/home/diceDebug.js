// Debug panel for tuning how the dice feel. Only loaded when the page is opened with ?debug.
//
// Sliders change the values live. Changes are kept in this browser (localStorage) so they
// survive a reload, but only apply in debug mode: normal visits always use diceTuning.js.

import "./diceDebug.css";
import { DEFAULTS, PANEL } from "./diceTuning.js";

const STORAGE_KEY = "dice-tuning";
const PANEL_KEYS = new Set(PANEL.flatMap((group) => group.items.map(([key]) => key)));

/** Values saved by an earlier debug session (only the ones that differ from the defaults) */
export function loadSavedTuning() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    // Only values the panel shows: anything else (a value since taken off the panel, or one
    // that no longer exists) would change the feel with no slider to see or undo it
    return Object.fromEntries(Object.entries(saved).filter(([k, v]) => PANEL_KEYS.has(k) && typeof v === "number"));
  } catch {
    return {};
  }
}

/** @param {ReturnType<import("./diceTray.js").createDiceTray>} tray */
export function createDebugPanel(tray) {
  const tune = tray.tuning;
  const rows = new Map(); // key -> { row, input, output, step }

  const panel = el("aside", "dice-debug");
  panel.dataset.diceIgnore = ""; // presses here never grab a die

  // ---- Header
  const header = el("header");
  header.append(el("h2", "", "Dice tuning"));
  const rollBtn = button("Roll", "primary", () => tray.roll());
  const resetBtn = iconButton(ICONS.reset, "Reset all", resetAll);
  // The panel sits at the bottom of the screen: the chevron points down to fold it to its
  // header, and up (CSS turns it) to open it again
  const foldBtn = iconButton(ICONS.chevron, "Collapse", () => {
    const folded = panel.classList.toggle("folded");
    foldBtn.title = folded ? "Expand" : "Collapse";
    foldBtn.setAttribute("aria-label", foldBtn.title);
    foldBtn.setAttribute("aria-expanded", String(!folded));
  });
  foldBtn.classList.add("fold");
  foldBtn.setAttribute("aria-expanded", "true");
  header.append(rollBtn, resetBtn, foldBtn);

  // ---- Live readouts
  const readout = el("div", "readout");

  panel.append(header, readout);

  // ---- Sliders
  for (const group of PANEL) {
    const section = el("section");
    section.append(el("h3", "", group.title));
    for (const [key, label, min, max, step] of group.items) {
      const row = el("div", "row");
      const name = el("label");
      name.append(el("span", "", label), el("span", "key", key));
      const output = el("output");
      output.title = `Default ${format(DEFAULTS[key], step)}. Click to reset`;
      output.addEventListener("click", () => setValue(key, DEFAULTS[key]));
      const input = document.createElement("input");
      input.type = "range";
      input.min = min;
      input.max = max;
      input.step = step;
      input.addEventListener("input", () => setValue(key, Number(input.value)));
      name.htmlFor = input.id = `dice-${key}`;
      row.append(name, output, input);
      section.append(row);
      rows.set(key, { row, input, output, step });
    }
    panel.append(section);
  }

  document.body.append(panel);
  rows.forEach((_, key) => show(key));

  // Readouts refresh a few times a second while the panel is open
  setInterval(() => {
    if (panel.classList.contains("folded")) return;
    const r = tray.getStats().release;
    readout.innerHTML = "";
    readout.append(
      line("Last release", r ? r.kind : "—", r && r.kind.startsWith("Thrown") ? "good" : r ? "warn" : ""),
      line("", r ? `hand ${Math.round(r.handPx)} px/s → launch ${r.launch.toFixed(1)} · paused ${r.stillFor ?? "—"} ms` : ""),
    );
  }, 150);

  // ---- Actions

  function setValue(key, value) {
    tune[key] = value;
    tray.applyTuning();
    show(key);
    save();
  }

  function show(key) {
    const { row, input, output, step } = rows.get(key);
    input.value = tune[key];
    output.textContent = format(tune[key], step);
    row.classList.toggle("changed", tune[key] !== DEFAULTS[key]);
  }

  function changed() {
    return [...PANEL_KEYS].filter((k) => tune[k] !== DEFAULTS[k]);
  }

  function save() {
    const diff = Object.fromEntries(changed().map((k) => [k, tune[k]]));
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(diff)); } catch { /* private mode */ }
  }

  function resetAll() {
    Object.assign(tune, DEFAULTS);
    tray.applyTuning();
    rows.forEach((_, key) => show(key));
    save();
  }
}

// ---------- small helpers ----------

function el(tag, className = "", text = "") {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

function button(text, className, onClick) {
  const b = el("button", className, text);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

// Line icons (24×24, drawn with the current text color)
const ICONS = {
  reset: ["M21 12a9 9 0 1 1-2.64-6.36", "M21 3v6h-6"], // circular arrow
  chevron: ["M6 9l6 6 6-6"],
};

/** A borderless button that is just an icon; `label` is its tooltip and accessible name */
function iconButton(paths, label, onClick) {
  const b = button("", "icon", onClick);
  b.title = label;
  b.setAttribute("aria-label", label);
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  b.append(svg);
  return b;
}

function line(label, value, tone = "") {
  const d = el("div");
  d.append(el("span", "label", label), el("span", tone, value));
  return d;
}

function format(value, step) {
  const decimals = (String(step).split(".")[1] || "").length;
  return Number(value).toFixed(decimals);
}

