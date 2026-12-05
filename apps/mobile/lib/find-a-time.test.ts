import { describe, expect, it } from "vitest";
import { parseSuggestions, slotPatch, slotSchedule } from "./find-a-time";

describe("slotSchedule", () => {
  it("uses the server's wall-clock day and time when present", () => {
    // 14:00Z is 09:00 in New York; the device zone must not matter.
    expect(
      slotSchedule({
        start: "2026-12-07T14:00:00.000Z",
        end: "2026-12-07T14:30:00.000Z",
        date: "2026-12-07",
        time: "09:00",
      })
    ).toEqual({ scheduled_date: "2026-12-07", scheduled_time: "09:00" });
  });

  it("falls back to the device zone for an older server", () => {
    const start = new Date(2026, 11, 7, 15, 45);
    expect(
      slotSchedule({ start: start.toISOString(), end: start.toISOString() })
    ).toEqual({ scheduled_date: "2026-12-07", scheduled_time: "15:45" });
  });

  it("ignores malformed wall-clock fields and uses the instant", () => {
    const start = new Date(2026, 0, 2, 8, 5);
    expect(
      slotSchedule({
        start: start.toISOString(),
        end: start.toISOString(),
        date: "Jan 2",
        time: "8am",
      })
    ).toEqual({ scheduled_date: "2026-01-02", scheduled_time: "08:05" });
  });

  it("returns null for an unreadable slot", () => {
    expect(slotSchedule({ start: "nope", end: "nope" })).toBeNull();
  });
});

describe("parseSuggestions", () => {
  it("keeps readable slots and the server's duration", () => {
    const res = parseSuggestions(
      {
        duration_minutes: 60,
        slots: [
          { start: "2026-12-07T14:00:00Z", end: "2026-12-07T15:00:00Z", date: "2026-12-07", time: "09:00" },
          { start: "bad", end: "bad" },
          null,
          { start: 1, end: 2 },
        ],
      },
      30
    );
    expect(res.durationMinutes).toBe(60);
    expect(res.slots).toHaveLength(1);
    expect(res.slots[0].time).toBe("09:00");
  });

  it("falls back on a missing body or duration", () => {
    expect(parseSuggestions(null, 45)).toEqual({ durationMinutes: 45, slots: [] });
    expect(parseSuggestions({ duration_minutes: 0, slots: "x" }, 30).durationMinutes).toBe(30);
  });
});

describe("slotPatch", () => {
  it("writes the day, the time and the duration the slot was sized for", () => {
    expect(
      slotPatch(
        { start: "2026-12-07T14:00:00Z", end: "2026-12-07T14:30:00Z", date: "2026-12-07", time: "09:00" },
        30
      )
    ).toEqual({ scheduled_date: "2026-12-07", scheduled_time: "09:00", duration_minutes: 30 });
  });
});
