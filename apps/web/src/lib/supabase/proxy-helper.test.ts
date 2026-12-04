// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// No cookie session: getUser() answers with no user, which is the state every
// request from the mobile app arrives in.
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: null } }) },
  }),
}));

const { updateSession } = await import("./proxy-helper");

function bearerRequest(path: string): NextRequest {
  return new NextRequest(`https://dodone.example${path}`, {
    headers: { Authorization: "Bearer token" },
  });
}

describe("updateSession with no cookie session", () => {
  // The mobile app calls these with a Bearer token and no cookies. A redirect
  // to /login comes back to fetch as the login page's HTML with a 200, which
  // the phone reports as "couldn't load calendar events" on every launch.
  it.each(["/api/calendar/events?start=2026-12-03&end=2026-12-04", "/api/calendar/list"])(
    "lets %s through to the route, which checks the token itself",
    async (path) => {
      const res = await updateSession(bearerRequest(path));
      expect(res.headers.get("location")).toBeNull();
      expect(res.status).toBe(200);
    }
  );

  it("still redirects an app page to /login", async () => {
    const res = await updateSession(bearerRequest("/today"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/login?next=%2Ftoday");
  });
});
