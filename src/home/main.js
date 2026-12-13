import "../styles/theme.css";
import "./home.css";

document.getElementById("year").textContent = new Date().getFullYear();

// Easter egg: two 3D dice that start next to the intro and can roll anywhere on the page.
// three.js + physics are big, so they load after the page is already on screen.
// Without WebGL the page simply goes without them.
// Open the page with ?debug to get a panel for tuning how they feel (src/home/diceDebug.js).
const hero = document.getElementById("hero");
const diceEl = document.getElementById("dice");
const DEBUG = new URLSearchParams(location.search).has("debug");

async function startDice() {
  const { createDiceTray } = await import("./diceTray.js");
  if (!DEBUG) {
    createDiceTray({ anchor: diceEl, count: 2 });
    return;
  }
  const debug = await import("./diceDebug.js");
  const tray = createDiceTray({ anchor: diceEl, count: 2, tuning: debug.loadSavedTuning() });
  debug.createDebugPanel(tray);
}

startDice().catch((err) => {
  console.warn("Dice unavailable:", err);
  diceEl.remove();
  hero.classList.add("no-dice");
});
