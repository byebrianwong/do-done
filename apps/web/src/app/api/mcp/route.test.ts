// @vitest-environment node
import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "./route";

/**
 * The route must query as the caller, and must stop rather than fall back to
 * the service-role client. `integration/mcp-rls.test.ts` shows what row-level
 * security then does with those queries.
 */

vi.mock("@/lib/oauth/store", () => ({
  resolveAccessToken: async () => ({ userId: "user-a" }),
}));

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const signingKey = JSON.stringify({ ...privateKey.export({ format: "jwk" }), kid: "k" });

const fetchMock = vi.fn<typeof fetch>(async () => Response.json([]));

const callListTasks = () =>
  POST(
    new Request("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        Authorization: "Bearer oauth-token",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "list_tasks", arguments: {} },
      }),
    })
  );

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://ref.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "sb_publishable_test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "sb_secret_test");
  vi.stubEnv("SUPABASE_JWT_SIGNING_KEY", signingKey);
});
afterEach(() => {
  fetchMock.mockClear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("sends every query with the publishable key and the caller's token", async () => {
  expect((await callListTasks()).status).toBe(200);

  expect(fetchMock).toHaveBeenCalled();
  for (const [, init] of fetchMock.mock.calls) {
    const headers = new Headers(init?.headers);
    expect(headers.get("apikey")).toBe("sb_publishable_test");
    const payload = headers.get("authorization")!.split(".")[1]!;
    expect(JSON.parse(Buffer.from(payload, "base64url").toString())).toMatchObject({
      sub: "user-a",
      role: "authenticated",
    });
  }
});

it.each([
  ["missing", ""],
  ["malformed", "not a key"],
])("answers 500 and queries nothing when the signing key is %s", async (_name, value) => {
  vi.stubEnv("SUPABASE_JWT_SIGNING_KEY", value);
  expect((await callListTasks()).status).toBe(500);
  expect(fetchMock).not.toHaveBeenCalled();
});
