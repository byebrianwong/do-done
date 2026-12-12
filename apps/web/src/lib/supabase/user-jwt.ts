import { createPrivateKey, sign, type KeyObject } from "node:crypto";

/**
 * Signs Supabase access tokens for a user we have already authenticated.
 *
 * The private key can impersonate any user of the project. Treat it like the
 * service-role key: server only, never logged, never in an error message.
 *
 * `server-only` is imported by `user-scoped.ts` rather than here, because
 * `tools/check-mcp-signing-key.mjs` runs this file directly in Node.
 */

/** Long enough to cover one request and clock drift. A new one is signed per request. */
const TOKEN_TTL_SECONDS = 5 * 60;

export interface UserJwtSigner {
  /** A token that Supabase reads as this user being signed in. */
  sign(userId: string): string;
}

/**
 * `jwkJson` is the one line `supabase gen signing-key --algorithm ES256`
 * prints. `supabaseUrl` becomes the issuer, as in the tokens Auth issues.
 */
export function createUserJwtSigner(
  jwkJson: string,
  supabaseUrl: string
): UserJwtSigner {
  const { key, kid } = readKey(jwkJson);
  const issuer = new URL("/auth/v1", supabaseUrl).toString();

  return {
    sign(userId) {
      const header = encode({ alg: "ES256", kid, typ: "JWT" });
      // No `iat`. PostgREST rejects a token issued "in the future", so a web
      // server whose clock runs fast would fail every call. It is optional.
      const payload = encode({
        iss: issuer,
        aud: "authenticated",
        role: "authenticated",
        sub: userId,
        exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS,
      });
      // JWTs use the raw r||s signature. Node's default is DER.
      const signature = sign("sha256", Buffer.from(`${header}.${payload}`), {
        key,
        dsaEncoding: "ieee-p1363",
      }).toString("base64url");
      return `${header}.${payload}.${signature}`;
    },
  };
}

function readKey(jwkJson: string): { key: KeyObject; kid: string } {
  // The original errors are dropped on purpose. `JSON.parse` quotes its input
  // in the message, which would put part of the key in the logs.
  try {
    const jwk = JSON.parse(jwkJson) as Record<string, unknown>;
    if (jwk.kty === "EC" && jwk.crv === "P-256" && jwk.d && jwk.kid) {
      return {
        key: createPrivateKey({ key: jwk, format: "jwk" }),
        kid: String(jwk.kid),
      };
    }
  } catch {
    // Reported below.
  }
  throw new Error(
    "SUPABASE_JWT_SIGNING_KEY must be an ES256 private key in JWK form, with a kid"
  );
}

function encode(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}
