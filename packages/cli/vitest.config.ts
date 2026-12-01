import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Same as the bundle: tests run against the core's source, never a stale core dist.
  resolve: { alias: { "@orthex/core": fileURLToPath(new URL("../core/src/index.ts", import.meta.url)) } },
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    testTimeout: 20_000,
  },
});
