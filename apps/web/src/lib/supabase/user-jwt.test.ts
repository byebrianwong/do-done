// @vitest-environment node
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createUserJwtSigner } from "./user-jwt";

const URL_ = "https://ref.supabase.co";
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = { ...privateKey.export({ format: "jwk" }), kid: "key-1" };

const decode = (part: string) =>
  JSON.parse(Buffer.from(part, "base64url").toString()) as Record<string, unknown>;

describe("createUserJwtSigner", () => {
  it("signs a short-lived token for one signed-in user", () => {
    const now = Date.now() / 1000;
    const token = createUserJwtSigner(JSON.stringify(jwk), URL_).sign("user-a");
    const [header, payload, signature] = token.split(".") as [string, string, string];

    expect(decode(header)).toEqual({ alg: "ES256", kid: "key-1", typ: "JWT" });
    const { exp, ...claims } = decode(payload);
    expect(claims).toEqual({
      iss: "https://ref.supabase.co/auth/v1",
      aud: "authenticated",
      role: "authenticated",
      sub: "user-a",
    });
    expect(exp as number).toBeGreaterThan(now + 60);
    expect(exp as number).toBeLessThanOrEqual(now + 300);
    expect(
      verify(
        "sha256",
        Buffer.from(`${header}.${payload}`),
        { key: createPublicKey(publicKey.export({ format: "pem", type: "spki" })), dsaEncoding: "ieee-p1363" },
        Buffer.from(signature, "base64url")
      )
    ).toBe(true);
  });

  it.each([
    ["not JSON", `secret-part ${jwk.d}`],
    ["no private half", JSON.stringify({ ...jwk, d: undefined })],
    ["no kid", JSON.stringify({ ...jwk, kid: undefined })],
    ["another key type", JSON.stringify({ ...jwk, kty: "RSA" })],
  ])("refuses a key that is %s, without quoting it", (_name, value) => {
    expect(() => createUserJwtSigner(value, URL_)).toThrow(
      /^SUPABASE_JWT_SIGNING_KEY must be an ES256 private key in JWK form, with a kid$/
    );
  });
});
