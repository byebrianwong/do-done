import { describe, it, expect } from "vitest";
import type { Task } from "@do-done/shared";
import {
  addDaysISO,
  buildAgenda,
  daysBetweenISO,
  describeNextOccurrence,
  describeTask,
  isOverdueOn,
  relativeDayLabel,
  renderAgenda,
  summarizeTaskDates,
  weekdayName,
  toTaskResult,
} from "./dates.js";

const TODAY = "2026-08-03"; // a Monday

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    user_id: "00000000-0000-4000-8000-0000000000ff",
    title: "Clean up room",
    description: null,
    status: "not_started",
    priority: "p2",
    project_id: null,
    scheduled_date: null,
    scheduled_time: null,
    deadline_date: null,
    deadline_time: null,
    duration_minutes: null,
    recurrence_rule: null,
    calendar_event_id: null,
    tags: [],
    parent_task_id: null,
    depth: 0,
    sort_order: 0,
    focus_override: null,
    created_at: "2026-08-01T00:00:00.000Z",
    updated_at: "2026-08-01T00:00:00.000Z",
    completed_at: null,
    ...overrides,
  } as Task;
}

describe("daysBetweenISO", () => {
  it("counts whole calendar days, signed", () => {
    expect(daysBetweenISO(TODAY, TODAY)).toBe(0);
    expect(daysBetweenISO(TODAY, "2026-08-10")).toBe(7);
    expect(daysBetweenISO(TODAY, "2026-07-31")).toBe(-3);
  });

  it("crosses month and year boundaries", () => {
    expect(daysBetweenISO("2026-12-31", "2027-01-01")).toBe(1);
    expect(daysBetweenISO("2026-02-28", "2026-03-01")).toBe(1); // 2026 isn't a leap year
    expect(daysBetweenISO("2024-02-28", "2024-03-01")).toBe(2); // 2024 is
  });

  it("is unaffected by a DST transition inside the span", () => {
    // US DST ends 2026-11-01. A local-midnight implementation would return 6.
    expect(daysBetweenISO("2026-10-29", "2026-11-05")).toBe(7);
  });

  it("returns null for garbage", () => {
    expect(daysBetweenISO(TODAY, "not-a-date")).toBeNull();
    expect(daysBetweenISO(TODAY, "2026-02-31")).toBeNull();
    expect(daysBetweenISO(TODAY, "2026-8-3")).toBeNull();
  });
});

describe("relativeDayLabel", () => {
  it("names the days around today", () => {
    expect(relativeDayLabel(TODAY, TODAY)).toBe("today");
    expect(relativeDayLabel("2026-08-04", TODAY)).toBe("tomorrow");
    expect(relativeDayLabel("2026-08-02", TODAY)).toBe("yesterday");
  });

  it("counts further out in both directions", () => {
    expect(relativeDayLabel("2026-08-07", TODAY)).toBe("in 4 days");
    expect(relativeDayLabel("2026-07-29", TODAY)).toBe("5 days ago");
  });
});

describe("weekdayName", () => {
  it("resolves the weekday from the calendar date alone", () => {
    expect(weekdayName("2026-08-03")).toBe("Monday");
    expect(weekdayName("2026-08-08")).toBe("Saturday");
    expect(weekdayName("nope")).toBeNull();
  });
});

describe("addDaysISO", () => {
  it("walks forward and back across month ends", () => {
    expect(addDaysISO("2026-08-31", 1)).toBe("2026-09-01");
    expect(addDaysISO("2026-01-01", -1)).toBe("2025-12-31");
    expect(addDaysISO(TODAY, 0)).toBe(TODAY);
  });
});

describe("isOverdueOn", () => {
  it("counts a past scheduled_date, not just a past deadline", () => {
    expect(isOverdueOn(task({ scheduled_date: "2026-08-01" }), TODAY)).toBe(true);
    expect(isOverdueOn(task({ deadline_date: "2026-08-01" }), TODAY)).toBe(true);
  });

  it("does not count today or the future", () => {
    expect(isOverdueOn(task({ scheduled_date: TODAY }), TODAY)).toBe(false);
    expect(isOverdueOn(task({ scheduled_date: "2026-08-04" }), TODAY)).toBe(false);
    expect(isOverdueOn(task(), TODAY)).toBe(false);
  });

  it("ignores closed tasks", () => {
    const past = { scheduled_date: "2026-07-01" };
    expect(isOverdueOn(task({ ...past, status: "done" }), TODAY)).toBe(false);
    expect(isOverdueOn(task({ ...past, status: "cancelled" }), TODAY)).toBe(
      false
    );
  });
});

describe("summarizeTaskDates", () => {
  it("reports a scheduled_date as scheduled, never as undated", () => {
    const dates = summarizeTaskDates(task({ scheduled_date: TODAY }), TODAY);
    expect(dates.scheduled_relative).toBe("today");
    expect(dates.deadline_relative).toBeNull();
    expect(dates.overdue).toBe(false);
    expect(dates.summary).toBe("scheduled for 2026-08-03 (Monday, today)");
  });

  it("keeps the two fields distinct when both are set", () => {
    const dates = summarizeTaskDates(
      task({ scheduled_date: TODAY, scheduled_time: "09:30", deadline_date: "2026-08-07" }),
      TODAY
    );
    expect(dates.summary).toBe(
      "scheduled for 2026-08-03 (Monday, today) at 09:30 · deadline 2026-08-07 (Friday, in 4 days)"
    );
  });

  it("flags overdue explicitly", () => {
    const dates = summarizeTaskDates(task({ scheduled_date: "2026-07-30" }), TODAY);
    expect(dates.overdue).toBe(true);
    expect(dates.summary).toContain("OVERDUE");
  });

  it("says so plainly when there is genuinely no date", () => {
    expect(summarizeTaskDates(task(), TODAY).summary).toBe("no date set");
  });
});

describe("toTaskResult", () => {
  it("adds the dates resolved against today", () => {
    const result = toTaskResult(task({ scheduled_date: "2026-08-04" }), TODAY);
    expect(result.scheduled_date).toBe("2026-08-04");
    expect(result.dates).toEqual({
      scheduled_relative: "tomorrow",
      deadline_relative: null,
      overdue: false,
      summary: "scheduled for 2026-08-04 (Tuesday, tomorrow)",
    });
  });

  it("sends only the listed fields, whatever else the row carries", () => {
    const row = {
      ...task({ project_id: "p", tags: ["home"], calendar_event_id: "evt" }),
      fts: "'clean':1 'room':3",
      calendar_etag: "123",
      some_future_column: "x",
    } as Task;
    expect(Object.keys(toTaskResult(row, TODAY)).sort()).toEqual([
      "created_at",
      "dates",
      "id",
      "priority",
      "project_id",
      "status",
      "tags",
      "title",
    ]);
  });

  it("still says in words that a task has no date", () => {
    const result = toTaskResult(task(), TODAY);
    expect(result).not.toHaveProperty("scheduled_date");
    expect(result.dates.summary).toBe(summarizeTaskDates(task(), TODAY).summary);
    expect(result.dates.summary).toMatch(/no (scheduled )?date|unscheduled|undated/i);
  });
});

describe("buildAgenda", () => {
  const base = { todayISO: TODAY, timezone: "America/Los_Angeles" };

  it("buckets a task on the day its scheduled_date falls", () => {
    const agenda = buildAgenda([task({ scheduled_date: "2026-08-04" })], {
      ...base,
      startISO: TODAY,
      days: 3,
    });
    expect(agenda.days.map((d) => d.date)).toEqual([
      "2026-08-03",
      "2026-08-04",
      "2026-08-05",
    ]);
    expect(agenda.days[0]!.entries).toHaveLength(0);
    expect(agenda.days[1]!.entries[0]!.reason).toBe("scheduled");
  });

  it("lists a task on both its scheduled day and its deadline", () => {
    const agenda = buildAgenda(
      [task({ scheduled_date: "2026-08-03", deadline_date: "2026-08-05" })],
      { ...base, startISO: TODAY, days: 3 }
    );
    expect(agenda.days[0]!.entries[0]!.reason).toBe("scheduled");
    expect(agenda.days[2]!.entries[0]!.reason).toBe("deadline");
    expect(agenda.days[1]!.entries).toHaveLength(0);
  });

  it("marks a same-day schedule and deadline as scheduled+deadline", () => {
    const agenda = buildAgenda(
      [task({ scheduled_date: TODAY, deadline_date: TODAY })],
      { ...base, startISO: TODAY, days: 1 }
    );
    expect(agenda.days[0]!.entries[0]!.reason).toBe("scheduled+deadline");
  });

  it("pulls overdue tasks out instead of dropping them off the window", () => {
    const agenda = buildAgenda(
      [task({ id: "late", scheduled_date: "2026-07-20" }), task({ scheduled_date: TODAY })],
      { ...base, startISO: TODAY, days: 1 }
    );
    expect(agenda.overdue.map((t) => t.id)).toEqual(["late"]);
    expect(agenda.days[0]!.entries).toHaveLength(1);
  });

  it("never double-counts an overdue task into a day bucket", () => {
    // Window reaching into the past: the overdue task's date IS in range.
    const agenda = buildAgenda([task({ id: "late", scheduled_date: "2026-08-01" })], {
      ...base,
      startISO: "2026-08-01",
      days: 5,
    });
    expect(agenda.overdue).toHaveLength(1);
    expect(agenda.days.flatMap((d) => d.entries)).toHaveLength(0);
  });

  it("leaves overdue tasks in their day bucket when overdue is suppressed", () => {
    const agenda = buildAgenda([task({ scheduled_date: "2026-08-01" })], {
      ...base,
      startISO: "2026-08-01",
      days: 5,
      includeOverdue: false,
    });
    expect(agenda.overdue).toHaveLength(0);
    expect(agenda.days[0]!.entries).toHaveLength(1);
  });

  it("omits closed and undated tasks", () => {
    const agenda = buildAgenda(
      [
        task({ id: "done", scheduled_date: TODAY, status: "done" }),
        task({ id: "undated" }),
      ],
      { ...base, startISO: TODAY, days: 1 }
    );
    expect(agenda.overdue).toHaveLength(0);
    expect(agenda.days[0]!.entries).toHaveLength(0);
  });
});

describe("renderAgenda", () => {
  it("states the day and timezone before anything else", () => {
    const text = renderAgenda(
      buildAgenda([], {
        todayISO: TODAY,
        timezone: "America/Los_Angeles",
        startISO: TODAY,
        days: 1,
      })
    );
    expect(text.split("\n")[0]).toBe(
      "Today is 2026-08-03 (Monday, today) in America/Los_Angeles."
    );
  });

  it("says an empty day is empty, and why undated work is missing", () => {
    const text = renderAgenda(
      buildAgenda([task()], {
        todayISO: TODAY,
        timezone: "UTC",
        startISO: TODAY,
        days: 1,
      })
    );
    expect(text).toContain("Nothing scheduled, no deadline.");
    expect(text).toContain("list_tasks");
  });

  it("shows overdue work above the day sections", () => {
    const text = renderAgenda(
      buildAgenda(
        [
          task({ id: "late", title: "Renew insurance", scheduled_date: "2026-07-28" }),
          task({ title: "Clean up desk", scheduled_date: TODAY }),
        ],
        {
          todayISO: TODAY,
          timezone: "UTC",
          startISO: TODAY,
          days: 1,
        }
      )
    );
    expect(text.indexOf("## Overdue (1)")).toBeLessThan(
      text.indexOf("## 2026-08-03")
    );
    expect(text).toContain("Renew insurance");
    expect(text).toContain("6 days ago");
  });
});

describe("describeTask", () => {
  it("puts priority, dates and id on one line", () => {
    expect(describeTask(task({ id: "abc", scheduled_date: TODAY }), TODAY)).toBe(
      "[p2] Clean up room — scheduled for 2026-08-03 (Monday, today) (id: abc)"
    );
  });
});

describe("describeNextOccurrence", () => {
  it("names the new task's id and when it is scheduled", () => {
    const next = task({
      id: "00000000-0000-4000-8000-000000000042",
      title: "Water the plants",
      scheduled_date: "2026-08-10",
    });
    const line = describeNextOccurrence(
      { data: { recurrence_rule: "FREQ=WEEKLY" }, next },
      TODAY
    );
    expect(line).toContain("00000000-0000-4000-8000-000000000042");
    expect(line).toContain("scheduled for 2026-08-10");
  });

  it("says so when the rule has no further date or the create failed", () => {
    expect(
      describeNextOccurrence({ data: { recurrence_rule: "FREQ=WEEKLY;UNTIL=20260801" }, next: null }, TODAY)
    ).toMatch(/no further date/);
    expect(
      describeNextOccurrence(
        { data: { recurrence_rule: "FREQ=DAILY" }, next: null, repeatError: new Error("boom") },
        TODAY
      )
    ).toMatch(/could not be created: boom/);
  });

  it("adds nothing for a task that does not repeat", () => {
    expect(describeNextOccurrence({ data: { recurrence_rule: null } }, TODAY)).toBeNull();
  });
});
