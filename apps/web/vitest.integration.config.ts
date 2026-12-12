import { defineConfig, mergeConfig } from "vitest/config";
import base from "./vitest.config";

/**
 * Tests that run the hosted MCP route against a real Supabase.
 *
 * Run with `pnpm --filter web test:mcp`. It needs Docker and the Supabase CLI,
 * so it is separate from `vitest run`. The unit tests mock the database and
 * cannot show that a row-level security policy holds.
 */
const merged = mergeConfig(
  base,
  defineConfig({
    test: {
      environment: "node",
      globalSetup: ["./integration/global-setup.ts"],
      testTimeout: 30_000,
      hookTimeout: 60_000,
    },
  })
);

// Replaced rather than merged: mergeConfig joins arrays, which would also run
// the jsdom suite here.
merged.test = {
  ...merged.test,
  include: ["integration/**/*.test.ts"],
  setupFiles: [],
};

export default merged;
