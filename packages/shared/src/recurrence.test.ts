import { describe, expect, it } from "vitest";
import {
  nextOccurrenceAfter,
  nextOccurrenceDates,
  parseRecurrenceRule,
} from "./recurrence.js";
import { RECURRENCE_PRESETS, nextOccurrenceNotice } from "./task-row.js";

// 2026-12-07 is a Monday.
const MON = "2026-12-07";

function next(rule: string, anchor: string, after = anchor): string | null {
  const parsed = parseRecurrenceRule(rule);
  if (!parsed) throw new Error(`unreadable: ${rule}`);
  return nextOccurrenceAfter(parsed, anchor, after);
}

describe("parseRecurrenceRule", () => {
  it("reads every preset the editors offer", () => {
    for (const preset of RECURRENCE_PRESETS) {
      if (preset.rule) expect(parseRecurrenceRule(preset.rule)).not.toBeNull();
    }
  });

  it("reads what the quick-add parser writes", () => {
    for (const rule of [
      "FREQ=WEEKLY;INTERVAL=2",
      "FREQ=WEEKLY;BYDAY=SA,SU",
      "FREQ=YEARLY",
      "FREQ=DAILY;INTERVAL=3",
      "FREQ=WEEKLY;BYDAY=MO,FR",
    ]) {
      expect(parseRecurrenceRule(rule)).not.toBeNull();
    }
  });

  it("accepts an RRULE: prefix and lower case", () => {
    expect(parseRecurrenceRule("RRULE:freq=daily")?.freq).toBe("DAILY");
  });

  it("refuses rules with parts it does not compute", () => {
    expect(parseRecurrenceRule("FREQ=HOURLY")).toBeNull();
    expect(parseRecurrenceRule("FREQ=WEEKLY;COUNT=3")).toBeNull();
    expect(parseRecurrenceRule("FREQ=MONTHLY;BYDAY=1MO")).toBeNull();
    expect(parseRecurrenceRule("FREQ=WEEKLY;BYDAY=XX")).toBeNull();
    expect(parseRecurrenceRule("FREQ=DAILY;INTERVAL=0")).toBeNull();
    expect(parseRecurrenceRule("")).toBeNull();
    expect(parseRecurrenceRule(null)).toBeNull();
  });
});

describe("nextOccurrenceAfter", () => {
  it("steps daily, weekly and by interval", () => {
    expect(next("FREQ=DAILY", MON)).toBe("2026-12-08");
    expect(next("FREQ=DAILY;INTERVAL=3", MON)).toBe("2026-12-10");
    expect(next("FREQ=WEEKLY", MON)).toBe("2026-12-14");
    expect(next("FREQ=WEEKLY;INTERVAL=2", MON)).toBe("2026-12-21");
  });

  it("walks weekdays over the weekend", () => {
    const weekdays = "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR";
    expect(next(weekdays, "2026-12-11")).toBe("2026-12-14"); // Fri → Mon
    expect(next(weekdays, MON)).toBe("2026-12-08");
  });

  it("picks the next listed day, and keeps an interval's weeks", () => {
    expect(next("FREQ=WEEKLY;BYDAY=MO,FR", MON)).toBe("2026-12-11");
    expect(next("FREQ=WEEKLY;BYDAY=MO,FR", "2026-12-11")).toBe("2026-12-14");
    // Every other week on Monday and Friday: after Friday the 11th, skip the
    // week of the 14th.
    expect(next("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR", "2026-12-11")).toBe("2026-12-21");
  });

  it("keeps the day of the month, and clamps a short month", () => {
    expect(next("FREQ=MONTHLY", "2026-12-01")).toBe("2027-01-01");
    expect(next("FREQ=MONTHLY", "2027-01-31")).toBe("2027-02-28");
    // Counting from the anchor, not from the clamped step, so March is the 31st.
    expect(next("FREQ=MONTHLY", "2027-01-31", "2027-02-28")).toBe("2027-03-31");
    expect(next("FREQ=MONTHLY;BYMONTHDAY=-1", "2027-01-31")).toBe("2027-02-28");
  });

  it("clamps Feb 29 in a common year", () => {
    expect(next("FREQ=YEARLY", "2028-02-29")).toBe("2029-02-28");
    expect(next("FREQ=YEARLY", MON)).toBe("2027-12-07");
  });

  it("skips occurrences up to and including the 'after' day", () => {
    // A daily task scheduled a week ago, completed today: tomorrow.
    expect(next("FREQ=DAILY", "2026-11-30", MON)).toBe("2026-12-08");
    // A weekly Monday task three weeks late, completed on a Monday: next Monday.
    expect(next("FREQ=WEEKLY", "2026-11-16", MON)).toBe("2026-12-14");
    expect(next("FREQ=MONTHLY", "2026-09-15", MON)).toBe("2026-12-15");
  });

  it("stops at UNTIL", () => {
    expect(next("FREQ=WEEKLY;UNTIL=20261210", MON)).toBeNull();
    expect(next("FREQ=WEEKLY;UNTIL=20261214T000000Z", MON)).toBe("2026-12-14");
  });
});

describe("nextOccurrenceDates", () => {
  const base = { recurrence_rule: "FREQ=WEEKLY", scheduled_date: null, deadline_date: null };

  it("returns null for a task that does not repeat", () => {
    expect(nextOccurrenceDates({ ...base, recurrence_rule: null }, MON)).toBeNull();
    expect(nextOccurrenceDates({ ...base, recurrence_rule: "FREQ=SECONDLY" }, MON)).toBeNull();
  });

  it("counts from the scheduled date when completed late", () => {
    expect(
      nextOccurrenceDates(
        { ...base, recurrence_rule: "FREQ=MONTHLY", scheduled_date: "2026-12-01" },
        "2026-12-05"
      )
    ).toEqual({ scheduled_date: "2027-01-01", deadline_date: null });
  });

  it("counts from the scheduled date when completed early", () => {
    // Weekly, scheduled Friday, done on the Monday before: the Friday after.
    expect(nextOccurrenceDates({ ...base, scheduled_date: "2026-12-11" }, MON)).toEqual({
      scheduled_date: "2026-12-18",
      deadline_date: null,
    });
  });

  it("moves a deadline by the same number of days", () => {
    expect(
      nextOccurrenceDates(
        { ...base, scheduled_date: "2026-12-07", deadline_date: "2026-12-09" },
        MON
      )
    ).toEqual({ scheduled_date: "2026-12-14", deadline_date: "2026-12-16" });
  });

  it("repeats a deadline when there is no scheduled date", () => {
    expect(nextOccurrenceDates({ ...base, deadline_date: "2026-12-04" }, MON)).toEqual({
      scheduled_date: null,
      deadline_date: "2026-12-11",
    });
  });

  it("schedules an undated repeating task from today", () => {
    expect(nextOccurrenceDates({ ...base, recurrence_rule: "FREQ=DAILY" }, MON)).toEqual({
      scheduled_date: "2026-12-08",
      deadline_date: null,
    });
  });
});

describe("nextOccurrenceNotice", () => {
  const now = new Date(2026, 11, 7, 12);
  it("names the day the task comes back", () => {
    expect(nextOccurrenceNotice({ scheduled_date: "2026-12-08", deadline_date: null }, now)).toBe(
      "Next: Tomorrow"
    );
    expect(nextOccurrenceNotice({ scheduled_date: null, deadline_date: "2026-12-10" }, now)).toBe(
      "Next: Thu, Dec 10"
    );
  });
  it("says nothing when there is no next occurrence", () => {
    expect(nextOccurrenceNotice(null, now)).toBeNull();
    expect(nextOccurrenceNotice(undefined, now)).toBeNull();
  });
});
