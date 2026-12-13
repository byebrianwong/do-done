// Build the web app against the local Supabase stack and serve it the way
// production does. Playwright starts this (see playwright.config.ts).
//
// `next dev` would be quicker to start, but it does not run the code that
// ships: no prerendering, no minified bundle, and different error handling.
import { spawn, spawnSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { localSupabase } from "../../../tools/testing/local-supabase.mjs";
import { MCP_TOKEN, MCP_USER_EMAIL, PORT } from "./constants.mjs";

const { url, anonKey, serviceKey } = localSupabase();

// The MCP endpoint's static token acts as one fixed user, named when the server
// starts, so that user has to exist before it does. Made fresh each run.
const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
const { data: existing } = await admin.auth.admin.listUsers({ perPage: 1000 });
for (const user of existing.users.filter((u) => u.email === MCP_USER_EMAIL)) {
  await admin.auth.admin.deleteUser(user.id);
}
const { data, error } = await admin.auth.admin.createUser({
  email: MCP_USER_EMAIL,
  email_confirm: true,
});
if (error) throw error;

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
  MCP_BEARER_TOKEN: MCP_TOKEN,
  DO_DONE_USER_ID: data.user.id,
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
