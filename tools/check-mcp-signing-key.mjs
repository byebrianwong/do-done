// Check that Supabase accepts the key the hosted MCP endpoint signs with.
//
//   node --no-warnings --env-file=apps/web/.env.local tools/check-mcp-signing-key.mjs
//
// Needs Node 22.18 or later, and these variables: NEXT_PUBLIC_SUPABASE_URL,
// NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_JWT_SIGNING_KEY.
//
// Run it after rotating the key and before deploying. It signs a token for a
// random user id that does not exist, so it can read no one's data. The key is
// never printed.

import { randomUUID } from "node:crypto";
import { createUserJwtSigner } from "../apps/web/src/lib/supabase/user-jwt.ts";

const {
  NEXT_PUBLIC_SUPABASE_URL: url,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: apikey,
  SUPABASE_JWT_SIGNING_KEY: key,
} = process.env;

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (!url || !apikey || !key) {
  fail(
    "Set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY and SUPABASE_JWT_SIGNING_KEY."
  );
}

let token;
try {
  token = createUserJwtSigner(key, url).sign(randomUUID());
} catch (e) {
  fail(e.message);
}

const response = await fetch(new URL("/rest/v1/tasks?select=id&limit=1", url), {
  headers: { apikey, Authorization: `Bearer ${token}` },
});
const body = await response.text();

if (response.status === 401) {
  fail(
    `Supabase does not trust this key yet. Import it, then click Rotate keys.\n${body}`
  );
}
if (!response.ok) fail(`Unexpected answer (HTTP ${response.status}).\n${body}`);
if (body.trim() !== "[]") {
  fail("A user that does not exist could read a task. Check the policies on tasks.");
}
console.log("OK: Supabase accepts the key, and row-level security applies.");
