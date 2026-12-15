import { defineConfig } from "vitest/config";

/**
 * Tests that run the API classes against a real local Supabase, built from
 * `supabase/migrations`. Start it with `pnpm db:start`, then `pnpm test:db`.
 *
 * These are separate from `vitest run` because they need Docker. The unit
 * tests mock the Supabase client, so they cannot see a row-level security
 * policy, a trigger, a check constraint or a malformed query. Several bugs
 * that reached production were exactly those.
 */
export default defineConfig({
  test: {
    include: ["integration/**/*.test.ts"],
    globalSetup: ["./integration/global-setup.ts"],
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
