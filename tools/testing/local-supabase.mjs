// The URL and keys of the local Supabase stack, read from the CLI each time and
// never written to disk. Every suite that needs a database goes through here.
import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function supabase(...args) {
  return execFileSync("supabase", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
}

/**
 * The suites create and delete users with the service key. Pointing them at
 * production has to be impossible, so anything but this machine is refused.
 */
export function localSupabase() {
  let status;
  try {
    status = JSON.parse(supabase("status", "-o", "json"));
  } catch {
    throw new Error("The local Supabase stack is not running. Start it with `pnpm db:start`.");
  }
  const { hostname } = new URL(status.API_URL);
  if (hostname !== "127.0.0.1" && hostname !== "localhost") {
    throw new Error(`Refusing to run tests against ${hostname}.`);
  }
  return {
    url: status.API_URL,
    anonKey: status.ANON_KEY,
    serviceKey: status.SERVICE_ROLE_KEY,
  };
}

/** Run one read-only statement and return its rows. */
export function queryLocal(sql) {
  return JSON.parse(supabase("db", "query", sql, "-o", "json", "--agent", "no"));
}
