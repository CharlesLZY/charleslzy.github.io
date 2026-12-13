// Keyboard shortcuts for the selected item.

import * as store from "./store.js";

const ARROWS = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

export function initKeyboard() {
  document.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT") return;
    if (!store.getSelected()) return;

    if (ARROWS[e.key]) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const [dx, dy] = ARROWS[e.key];
      store.nudge(dx * step, dy * step);
      return;
    }

    // Use e.code so Q / E still work when a Chinese input method is active
    switch (e.code) {
      case "KeyQ":
        e.preventDefault();
        store.rotateBy(e.shiftKey ? -15 : -90);
        break;
      case "KeyE":
        e.preventDefault();
        store.rotateBy(e.shiftKey ? 15 : 90);
        break;
      case "Delete":
      case "Backspace":
        e.preventDefault();
        store.deleteSelected();
        break;
    }
  });
}
