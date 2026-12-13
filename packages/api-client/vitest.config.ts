import { defineConfig } from "vitest/config";

/** Unit tests only. The database tests have their own config and need Docker. */
export default defineConfig({
  test: { include: ["src/**/*.test.ts"] },
});
