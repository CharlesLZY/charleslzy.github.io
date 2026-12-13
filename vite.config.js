import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

const page = (path) => fileURLToPath(new URL(path, import.meta.url));

// Multi-page site. Every page is a real index.html, so GitHub Pages serves
// clean URLs like /tools/ and /tools/room-planner/.
// To add a tool: create tools/<name>/index.html and add it here.
export default defineConfig({
  build: {
    // The dice tray chunk (three.js + cannon-es, ~160 kB gzipped) is lazy-loaded
    // after the homepage renders, so its size doesn't block anything.
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      input: {
        home: page("./index.html"),
        tools: page("./tools/index.html"),
        roomPlanner: page("./tools/room-planner/index.html"),
      },
    },
  },
});
