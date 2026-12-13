import "../../styles/theme.css";
import "./style.css";
import { initCanvas } from "./canvas/canvas.js";
import { initSidebar } from "./sidebar.js";
import { initKeyboard } from "./keyboard.js";
import { initStore, subscribe, snapshot } from "./store.js";
import { loadLayout, startAutoSave } from "./persistence.js";

// Subscribers must be registered before the store emits its first state
initCanvas(document.getElementById("svg"));
initSidebar();
initKeyboard();

// Create all rooms: restore the last saved layout, or fall back to presets
initStore(loadLayout());

// From now on, every change is saved to localStorage
startAutoSave(subscribe, snapshot);
