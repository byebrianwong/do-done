import { describe, expect, it } from "vitest";
import {
  CALENDAR_RETURN_URL,
  connectErrorMessage,
  isCalendarReturnPath,
  queryParams,
  readConnectReturn,
} from "./calendar-connect-return";

const STATE = "app1.body.sig";

describe("readConnectReturn", () => {
  it("reads a code whose state matches", () => {
    const url = `${CALENDAR_RETURN_URL}?code=4%2F0Ab-xy&state=${encodeURIComponent(STATE)}`;
    expect(readConnectReturn(url, STATE)).toEqual({ kind: "code", code: "4/0Ab-xy" });
  });

  it("refuses a code from another flow", () => {
    const url = `${CALENDAR_RETURN_URL}?code=abc&state=app1.other.sig`;
    expect(readConnectReturn(url, STATE)).toEqual({ kind: "mismatch" });
  });

  it("passes Google's error through, ahead of any code", () => {
    expect(
      readConnectReturn(`${CALENDAR_RETURN_URL}?error=access_denied`, STATE)
    ).toEqual({ kind: "error", error: "access_denied" });
  });

  it("treats a return with no code as an error", () => {
    expect(readConnectReturn(CALENDAR_RETURN_URL, STATE)).toEqual({
      kind: "error",
      error: "no_code",
    });
  });

  it("ignores URLs that are not the return", () => {
    expect(readConnectReturn("dodone://today?code=x", STATE)).toEqual({ kind: "other" });
  });
});

describe("isCalendarReturnPath", () => {
  it("accepts every shape the OS or router hands over", () => {
    expect(isCalendarReturnPath("dodone://calendar/connected?code=x")).toBe(true);
    expect(isCalendarReturnPath("dodone:///calendar/connected")).toBe(true);
    expect(isCalendarReturnPath("/calendar/connected?error=x")).toBe(true);
    expect(isCalendarReturnPath("calendar/connected/")).toBe(true);
  });

  it("rejects other routes", () => {
    expect(isCalendarReturnPath("/calendar")).toBe(false);
    expect(isCalendarReturnPath("dodone://calendars")).toBe(false);
    expect(isCalendarReturnPath("/calendar/connected-not")).toBe(false);
  });
});

describe("queryParams", () => {
  it("decodes values and ignores the fragment", () => {
    expect(queryParams("x://y?a=1%202&b=c+d#frag")).toEqual({ a: "1 2", b: "c d" });
  });

  it("skips a malformed escape instead of throwing", () => {
    expect(queryParams("x://y?a=%E0%A4%A&b=2")).toEqual({ b: "2" });
  });

  it("returns nothing without a query", () => {
    expect(queryParams("x://y")).toEqual({});
  });
});

describe("connectErrorMessage", () => {
  it("does not call a cancel an error", () => {
    expect(connectErrorMessage("access_denied")).toBe("Google Calendar was not connected.");
  });

  it("explains an expired link", () => {
    expect(connectErrorMessage("invalid_state")).toMatch(/expired/);
  });
});
