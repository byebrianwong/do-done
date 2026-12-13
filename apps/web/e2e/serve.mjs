// Build the web app against the local Supabase stack and serve it the way
// production does. Playwright starts this (see playwright.config.ts).
//
// `next dev` would be quicker to start, but it does not run the code that
// ships: no prerendering, no minified bundle, and different error handling.
import { spawn, spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { localSupabase } from "../../../tools/testing/local-supabase.mjs";
import { PORT } from "./constants.mjs";

const { url, anonKey, serviceKey } = localSupabase();

// The MCP endpoint answers 500 without a signing key. The database does not trust
// this one, so it only gets as far as the token check, which is all that is
// tested here.
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const signingKey = JSON.stringify({ ...privateKey.export({ format: "jwk" }), kid: "e2e" });

const env = {
  ...process.env,
  // 22 hours ahead of the test browser, so the two almost never agree on what
  // day it is. Production runs in UTC, where a page that draws the server's day
  // instead of the user's is only wrong for part of each evening. A test against
  // that would pass or fail by the time of day.
  TZ: "Pacific/Kiritimati",
  // Set here, so they win over any .env.local that points at production.
  NEXT_PUBLIC_SUPABASE_URL: url,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
  SUPABASE_SERVICE_ROLE_KEY: serviceKey,
  APP_URL: `http://localhost:${PORT}`,
  SUPABASE_JWT_SIGNING_KEY: signingKey,
  CALENDAR_CRON_SECRET: "e2e-cron-secret",
  GOOGLE_CLIENT_ID: "e2e-client-id",
  GOOGLE_CLIENT_SECRET: "e2e-client-secret",
};

if (!process.env.E2E_SKIP_BUILD) {
  const build = spawnSync("pnpm", ["exec", "next", "build"], { env, stdio: "inherit" });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

const server = spawn("pnpm", ["exec", "next", "start", "-p", String(PORT)], {
  env,
  stdio: "inherit",
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill(signal));
server.on("exit", (code) => process.exit(code ?? 0));
