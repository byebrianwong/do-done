import { describe, expect, it } from "vitest";
import {
  APP_RETURN_URL,
  appReturnUrl,
  appStateSecret,
  hashVerifier,
  isAppState,
  isCallbackUri,
  newVerifier,
  signAppState,
  verifierMatches,
  verifyAppState,
  type AppConnectState,
} from "./calendar-app-connect";

const SECRET = appStateSecret("test-client-secret");
const NOW = 1_800_000_000_000;

function state(over: Partial<AppConnectState> = {}): AppConnectState {
  return {
    uid: "user-1",
    exp: NOW + 60_000,
    vh: hashVerifier("v"),
    ru: "https://dodone.example.com/api/calendar/callback",
    ...over,
  };
}

describe("app connect state", () => {
  it("round-trips a signed state", () => {
    const s = state();
    expect(verifyAppState(signAppState(s, SECRET), SECRET, NOW)).toEqual(s);
  });

  it("is told apart from a web state, which is a bare user id", () => {
    expect(isAppState(signAppState(state(), SECRET))).toBe(true);
    expect(isAppState("2f1c0e1a-5b7d-4c55-9a51-1d9a3d3c1a11")).toBe(false);
    expect(isAppState(null)).toBe(false);
  });

  it("refuses an expired state", () => {
    const signed = signAppState(state({ exp: NOW }), SECRET);
    expect(verifyAppState(signed, SECRET, NOW)).toBeNull();
  });

  it("refuses a state signed with another key", () => {
    const signed = signAppState(state(), appStateSecret("other"));
    expect(verifyAppState(signed, SECRET, NOW)).toBeNull();
  });

  it("refuses a state whose body was changed after signing", () => {
    const signed = signAppState(state(), SECRET);
    const sig = signed.slice(signed.lastIndexOf(".") + 1);
    const forgedBody = Buffer.from(
      JSON.stringify(state({ uid: "attacker" })),
      "utf8"
    ).toString("base64url");
    expect(verifyAppState(`app1.${forgedBody}.${sig}`, SECRET, NOW)).toBeNull();
  });

  it("refuses malformed input without throwing", () => {
    for (const bad of ["app1.", "app1.abc", "app1.a.b.c", "app1..x", "app1.%%%.%%%"]) {
      expect(verifyAppState(bad, SECRET, NOW)).toBeNull();
    }
  });

  it("refuses a state whose redirect URI is not the callback", () => {
    const signed = signAppState(
      state({ ru: "https://evil.example.com/steal" }),
      SECRET
    );
    expect(verifyAppState(signed, SECRET, NOW)).toBeNull();
  });
});

describe("isCallbackUri", () => {
  it("accepts the https callback and the localhost one", () => {
    expect(isCallbackUri("https://dodone.byebrianwong.com/api/calendar/callback")).toBe(true);
    expect(isCallbackUri("http://localhost:3000/api/calendar/callback")).toBe(true);
  });

  it("refuses plain http elsewhere, other paths, and query strings", () => {
    expect(isCallbackUri("http://dodone.byebrianwong.com/api/calendar/callback")).toBe(false);
    expect(isCallbackUri("https://dodone.byebrianwong.com/api/calendar/callbackx")).toBe(false);
    expect(isCallbackUri("https://x.com/api/calendar/callback?next=evil")).toBe(false);
    expect(isCallbackUri("dodone://calendar/connected")).toBe(false);
    expect(isCallbackUri("not a url")).toBe(false);
  });
});

describe("verifier", () => {
  it("matches only the verifier whose hash was signed", () => {
    const v = newVerifier();
    const s = state({ vh: hashVerifier(v) });
    expect(verifierMatches(s, v)).toBe(true);
    expect(verifierMatches(s, newVerifier())).toBe(false);
    expect(verifierMatches(state({ vh: "short" }), v)).toBe(false);
  });

  it("is random and long enough", () => {
    expect(newVerifier()).not.toBe(newVerifier());
    expect(newVerifier().length).toBeGreaterThanOrEqual(43);
  });
});

describe("appReturnUrl", () => {
  it("always targets the fixed app URL", () => {
    const url = appReturnUrl({ code: "4/abc", state: "app1.x.y" });
    expect(url.startsWith(`${APP_RETURN_URL}?`)).toBe(true);
    const q = new URLSearchParams(url.split("?")[1]);
    expect(q.get("code")).toBe("4/abc");
    expect(q.get("state")).toBe("app1.x.y");
  });

  it("carries an error without a code", () => {
    const q = new URLSearchParams(
      appReturnUrl({ error: "access_denied" }).split("?")[1]
    );
    expect(q.get("error")).toBe("access_denied");
    expect(q.has("code")).toBe(false);
  });
});
