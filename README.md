# charleslzy.github.io

Personal homepage of Charles Liang (梁致远). Vite + vanilla JS, no framework.

- `/` — homepage; the two dice next to the intro are a small easter egg: tap, drag or flick one, press and hold to pick up both, shake while holding to rattle them. They can roll anywhere on the page (three.js + cannon-es, lazy-loaded)
- `/tools/` — small ad-hoc apps
- `/tools/room-planner/` — room layout planner (works on phones)

## Develop

```bash
npm install
npm run dev
```

## Tuning the dice

Open the homepage with `?debug` (e.g. `http://localhost:5173/?debug`) to get a small panel
for the physics: floor and page-edge bounce, gravity and floor friction. Everything else
(throw strength, hold height, shaking, size...) is tuned in code, in `src/home/diceTuning.js`.
Changes apply live and are kept in that browser, but only in debug mode; normal visits
always use the defaults. "复制改动" copies the values you changed: paste them over the
same lines in `DEFAULTS` in `src/home/diceTuning.js` to make them permanent.

## Deploy

Pushing to `main` builds the site and publishes it to GitHub Pages
(`.github/workflows/deploy.yml`).

One-time setup: in the repo go to **Settings → Pages → Build and deployment → Source**
and choose **GitHub Actions**.

## Layout

```
index.html                  homepage
tools/index.html            tools list
tools/room-planner/         room planner page
src/styles/theme.css        shared dark/amber theme (Fredoka)
src/home/                   homepage script + the 3D dice easter egg:
  diceTray.js               dice physics, rendering and input
  diceTuning.js             how the dice feel (all tunable values)
  impactFriction.js         physics add-on: hard landings grip, so thrown dice tumble instead of sliding
  diceDebug.js/.css         tuning panel, only loaded with ?debug
src/tools/                  tools list styles
src/tools/room-planner/     room planner app
public/                     static files (favicon)
```

## Adding a tool

1. Create `tools/<name>/index.html` and its code under `src/tools/<name>/`.
2. Add the page to `build.rollupOptions.input` in `vite.config.js`.
3. Add a card for it in `tools/index.html`.
