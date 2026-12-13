// Auto-save the layout to localStorage and load it back on start.
//
// Storage is per browser and per origin (e.g. http://localhost:5173),
// which is why vite.config.js pins the dev server port.

const STORAGE_KEY = "room-planner:layout:v1";
const SAVE_DELAY = 300; // ms, debounce so dragging doesn't write on every frame

export function loadLayout() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    return data && data.version === 1 ? data : null;
  } catch (err) {
    console.warn("Could not load saved layout, using presets instead.", err);
    return null;
  }
}

function saveLayout(data) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch (err) {
    console.warn("Could not save layout.", err);
  }
}

// Save `getSnapshot()` shortly after every state change, and once more when the page closes
export function startAutoSave(subscribe, getSnapshot) {
  let timer = null;

  const flush = () => {
    clearTimeout(timer);
    timer = null;
    saveLayout(getSnapshot());
  };

  subscribe(() => {
    clearTimeout(timer);
    timer = setTimeout(flush, SAVE_DELAY);
  });

  window.addEventListener("beforeunload", () => {
    if (timer) flush();
  });
}
