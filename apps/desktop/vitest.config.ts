import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const E2E = "test/e2e.test.ts";

export default defineConfig({
  // Same as the bundle: tests run against the core's source, never a stale core dist.
  resolve: { alias: { "@orthex/core": fileURLToPath(new URL("../../packages/core/src/index.ts", import.meta.url)) } },
  test: {
    environment: "node",
    projects: [
      { extends: true, test: { name: "unit", include: ["test/**/*.test.ts"], exclude: [E2E] } },
      // The built app in a real Electron: `npm run test:e2e` (builds first). `npm test` runs only "unit".
      { extends: true, test: { name: "e2e", include: [E2E], testTimeout: 60_000, hookTimeout: 90_000 } },
    ],
  },
});
