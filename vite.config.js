import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

const page = (path) => fileURLToPath(new URL(path, import.meta.url));

// To add a page: create <name>/index.html and add it to the inputs below, so
// GitHub Pages serves it at a clean URL like /<name>/.
export default defineConfig({
  build: {
    // The dice tray chunk (three.js + cannon-es, ~160 kB gzipped) is lazy-loaded
    // after the homepage renders, so its size doesn't block anything.
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      input: {
        home: page("./index.html"),
      },
    },
  },
});
