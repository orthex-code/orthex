import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const fontDir = path.resolve(here, "../../public/fonts/terminal");

/**
 * Serves the terminal font (and its licence note) at /fonts/ in dev and emits it there in the build. The repo's
 * public/ belongs to the Next site, so only this one folder is taken from it.
 */
function terminalFont(): Plugin {
  const files = ["Terminal-VT323.woff2", "FONT-INFO.txt"];
  return {
    name: "orthex-terminal-font",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = req.url?.startsWith("/fonts/") ? req.url.slice("/fonts/".length).split("?")[0] : undefined;
        if (!name || !files.includes(name)) return next();
        res.setHeader("content-type", name.endsWith(".woff2") ? "font/woff2" : "text/plain; charset=utf-8");
        res.end(fs.readFileSync(path.join(fontDir, name)));
      });
    },
    generateBundle() {
      for (const name of files) {
        this.emitFile({ type: "asset", fileName: `fonts/${name}`, source: fs.readFileSync(path.join(fontDir, name)) });
      }
    },
  };
}

export default defineConfig({
  root: here,
  base: "/",
  // Nothing else from the repo's public/ is copied.
  publicDir: false,
  plugins: [terminalFont()],
  // Inline config: never pick up the Next site's postcss.config.mjs (Tailwind) from the repo root.
  css: { postcss: {} },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    // three.js makes the one chunk large; it is served locally, so the size warning is noise.
    chunkSizeWarningLimit: 2000,
  },
});
