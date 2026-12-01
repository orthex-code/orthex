import path from "node:path";
import { defineConfig } from "tsup";

const coreSrc = path.resolve(__dirname, "../../packages/core/src/index.ts");

export default defineConfig({
  entry: { main: "src/main.ts" },
  // CommonJS: the safest format for Electron's main process. Output: dist/main.js.
  format: ["cjs"],
  platform: "node",
  target: "node22",
  clean: true,
  sourcemap: true,
  // Self-contained: the core (from its source, never a stale dist) and all of its dependencies are bundled, so the
  // packaged app needs no node_modules. Electron is provided at runtime; ws's native speed-ups are optional.
  // (noExternal wins over `external` in tsup, so the exceptions live in the pattern itself.)
  noExternal: [/^(?!(electron|bufferutil|utf-8-validate)$)/],
  external: ["electron", "bufferutil", "utf-8-validate"],
  esbuildPlugins: [
    {
      name: "orthex-core-source",
      setup(build) {
        build.onResolve({ filter: /^@orthex\/core$/ }, () => ({ path: coreSrc }));
      },
    },
  ],
});
