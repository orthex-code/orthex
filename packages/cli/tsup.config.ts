import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "tsup";

const coreSrc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../core/src/index.ts");

export default defineConfig({
  entry: ["src/cli.ts"],
  format: ["esm"],
  platform: "node",
  target: "node20",
  clean: true,
  sourcemap: true,
  // The core is bundled from its source (never a stale dist); its runtime dependencies stay external
  // because they are listed in this package's dependencies.
  noExternal: ["@orthex/core"],
  esbuildPlugins: [
    {
      name: "orthex-core-source",
      setup(build) {
        build.onResolve({ filter: /^@orthex\/core$/ }, () => ({ path: coreSrc }));
      },
    },
  ],
});
