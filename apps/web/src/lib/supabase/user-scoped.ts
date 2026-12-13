import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createUserJwtSigner } from "./user-jwt";

/**
 * Supabase client that acts as one user, so row-level security applies.
 *
 * For server code that knows who the caller is but has no Supabase session for
 * them. The hosted MCP endpoint is the case it exists for: the caller holds one
 * of our own OAuth tokens, which Supabase does not recognise. Only pass a user
 * id that has been authenticated.
 *
 * Throws when an env var is missing or the key is malformed. It never falls
 * back to the service-role client: that would switch row-level security off
 * with nothing to show for it.
 */
export function createUserScopedSupabase(userId: string): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const signingKey = process.env.SUPABASE_JWT_SIGNING_KEY;

  if (!url || !publishableKey || !signingKey) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY and SUPABASE_JWT_SIGNING_KEY must be set"
    );
  }

  const signer = createUserJwtSigner(signingKey, url);
  // supabase-js calls this before every request, so a tool that makes hundreds
  // of them never outlives its token.
  return createClient(url, publishableKey, {
    accessToken: async () => signer.sign(userId),
  });
}
