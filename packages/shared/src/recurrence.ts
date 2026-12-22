/**
 * The next occurrence of a repeating task.
 *
 * `tasks.recurrence_rule` holds an RRULE string such as `FREQ=WEEKLY`. When a
 * repeating task is completed, `TasksApi.update` creates the next occurrence
 * on the dates `nextOccurrenceDates` returns. See root CLAUDE.md, *Repeating
 * tasks*.
 *
 * Only the parts of RFC 5545 that DoDone writes are read: FREQ (DAILY, WEEKLY,
 * MONTHLY, YEARLY), INTERVAL, BYDAY with plain weekday codes, a single
 * BYMONTHDAY, and UNTIL. A rule with any other part returns null, and the task
 * completes like a task that does not repeat. A wrong next date is worse than
 * none: it files the task on a day the user never chose.
 *
 * All arithmetic is on `YYYY-MM-DD` strings at UTC midnight, so the device
 * clock and DST never shift a day. The caller passes "today" already resolved
 * in the user's timezone.
 */

export type RecurrenceFreq = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";

const WEEKDAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;
type WeekdayCode = (typeof WEEKDAY_CODES)[number];

export interface ParsedRecurrence {
  freq: RecurrenceFreq;
  interval: number;
  /** Days of the week, 0 = Sunday. Empty when the rule has no BYDAY. */
  byDay: number[];
  /** Day of the month; negative counts from the end (-1 = last day). */
  byMonthDay: number | null;
  /** Last allowed date, inclusive. */
  until: string | null;
}

/** Parts we read. Anything else makes the rule unreadable. */
const KNOWN_PARTS = new Set(["FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY", "UNTIL", "WKST"]);

/** Read an RRULE string, or return null if it uses anything we do not handle. */
export function parseRecurrenceRule(rule: string | null | undefined): ParsedRecurrence | null {
  if (!rule) return null;
  const body = rule.trim().replace(/^RRULE:/i, "");
  if (!body) return null;
  const parts: Record<string, string> = {};
  for (const piece of body.split(";")) {
    if (!piece) continue;
    const [rawKey, value] = piece.split("=");
    const key = rawKey?.trim().toUpperCase();
    if (!key || value === undefined || !KNOWN_PARTS.has(key)) return null;
    parts[key] = value.trim().toUpperCase();
  }

  const freq = parts.FREQ;
  if (freq !== "DAILY" && freq !== "WEEKLY" && freq !== "MONTHLY" && freq !== "YEARLY") {
    return null;
  }

  let interval = 1;
  if (parts.INTERVAL !== undefined) {
    if (!/^\d+$/.test(parts.INTERVAL)) return null;
    interval = Number(parts.INTERVAL);
    if (interval < 1) return null;
  }

  const byDay: number[] = [];
  if (parts.BYDAY !== undefined) {
    // Plain codes only. "1MO" (the first Monday) has an ordinal we do not
    // compute, and BYDAY only means a weekday filter on DAILY and WEEKLY.
    if (freq !== "DAILY" && freq !== "WEEKLY") return null;
    for (const code of parts.BYDAY.split(",")) {
      const index = WEEKDAY_CODES.indexOf(code as WeekdayCode);
      if (index < 0) return null;
      if (!byDay.includes(index)) byDay.push(index);
    }
    if (byDay.length === 0) return null;
  }

  let byMonthDay: number | null = null;
  if (parts.BYMONTHDAY !== undefined) {
    if (freq !== "MONTHLY" || !/^-?\d+$/.test(parts.BYMONTHDAY)) return null;
    byMonthDay = Number(parts.BYMONTHDAY);
    if (byMonthDay === 0 || byMonthDay > 31 || byMonthDay < -31) return null;
  }

  let until: string | null = null;
  if (parts.UNTIL !== undefined) {
    const m = /^(\d{4})(\d{2})(\d{2})/.exec(parts.UNTIL);
    if (!m) return null;
    until = `${m[1]}-${m[2]}-${m[3]}`;
  }

  return { freq, interval, byDay, byMonthDay, until };
}

// ── Date arithmetic on YYYY-MM-DD ─────────────────────

function toUtc(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`);
}

function fromUtc(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function isIsoDate(iso: string | null | undefined): iso is string {
  return !!iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) && !Number.isNaN(toUtc(iso).getTime());
}

export function addDaysISO(iso: string, days: number): string {
  const d = toUtc(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return fromUtc(d);
}

/** Whole days from `a` to `b` (positive when `b` is later). */
export function daysBetweenISO(a: string, b: string): number {
  return Math.round((toUtc(b).getTime() - toUtc(a).getTime()) / 86_400_000);
}

function daysInMonth(year: number, month0: number): number {
  return new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
}

/**
 * The given day of the month, `months` months after `iso`. A day the target
 * month does not have is moved to its last day: "monthly on the 31st" lands on
 * Feb 28, not in March.
 */
function monthDayAfter(iso: string, months: number, day: number): string {
  const d = toUtc(iso);
  const total = d.getUTCMonth() + months;
  const year = d.getUTCFullYear() + Math.floor(total / 12);
  const month0 = ((total % 12) + 12) % 12;
  const last = daysInMonth(year, month0);
  const resolved = day < 0 ? last + 1 + day : day;
  const clamped = Math.min(Math.max(resolved, 1), last);
  return fromUtc(new Date(Date.UTC(year, month0, clamped)));
}

/** Monday of the week holding `iso` (RFC 5545's default WKST). */
function weekStart(iso: string): string {
  const dow = toUtc(iso).getUTCDay();
  return addDaysISO(iso, -((dow + 6) % 7));
}

/** Safety bound on the day-by-day search: about 25 years. */
const MAX_DAY_STEPS = 9200;

/**
 * The first occurrence strictly after `afterISO`, counting the series from
 * `anchorISO`. The anchor is the task's current date, which is usually an
 * occurrence itself. Returns null past UNTIL, or if nothing is found within
 * the search bound.
 */
export function nextOccurrenceAfter(
  rule: ParsedRecurrence,
  anchorISO: string,
  afterISO: string
): string | null {
  const after = afterISO < anchorISO ? anchorISO : afterISO;
  let next: string | null = null;

  if (rule.byDay.length > 0) {
    // A weekday filter: walk the days. INTERVAL counts days (DAILY) or weeks
    // (WEEKLY) from the anchor's day or week.
    const anchorWeek = weekStart(anchorISO);
    let day = addDaysISO(after, 1);
    for (let i = 0; i < MAX_DAY_STEPS; i++, day = addDaysISO(day, 1)) {
      if (!rule.byDay.includes(toUtc(day).getUTCDay())) continue;
      const step =
        rule.freq === "DAILY"
          ? daysBetweenISO(anchorISO, day)
          : daysBetweenISO(anchorWeek, weekStart(day)) / 7;
      if (step % rule.interval === 0) {
        next = day;
        break;
      }
    }
  } else if (rule.freq === "DAILY" || rule.freq === "WEEKLY") {
    const period = rule.interval * (rule.freq === "WEEKLY" ? 7 : 1);
    const gap = daysBetweenISO(anchorISO, after);
    const k = Math.floor(gap / period) + 1;
    next = addDaysISO(anchorISO, k * period);
  } else {
    // MONTHLY and YEARLY step from the anchor, never from the previous step,
    // so a clamped Feb 28 does not pull later months back to the 28th.
    const monthsPerStep = rule.interval * (rule.freq === "YEARLY" ? 12 : 1);
    const day = rule.byMonthDay ?? toUtc(anchorISO).getUTCDate();
    for (let k = 0; k < 12 * 100; k++) {
      const candidate = monthDayAfter(anchorISO, k * monthsPerStep, day);
      if (candidate > after) {
        next = candidate;
        break;
      }
    }
  }

  if (next && rule.until && next > rule.until) return null;
  return next;
}

export interface OccurrenceDates {
  scheduled_date: string | null;
  deadline_date: string | null;
}

/**
 * Where the next occurrence of a repeating task goes, or null when there is
 * none (no rule, a rule we cannot read, or past UNTIL).
 *
 * - **It counts from the task's date, not from the day it was completed.** A
 *   monthly bill scheduled for the 1st stays on the 1st when it is paid on the
 *   5th. Counting from the completion day would let every late payment push
 *   the series later.
 * - **It skips dates that have already passed.** The next occurrence is the
 *   first one after both the task's date and today. A daily task finished a
 *   week late comes back tomorrow, not seven times for the days it missed.
 *   Today itself is skipped too: the task was just done today.
 * - **The scheduled date is the one that repeats.** A deadline set beside it
 *   moves by the same number of days. A task with only a deadline repeats its
 *   deadline. A task with neither gets a scheduled date, counted from today.
 */
export function nextOccurrenceDates(
  task: {
    recurrence_rule: string | null;
    scheduled_date: string | null;
    deadline_date: string | null;
  },
  todayISO: string
): OccurrenceDates | null {
  const rule = parseRecurrenceRule(task.recurrence_rule);
  if (!rule || !isIsoDate(todayISO)) return null;

  const scheduled = isIsoDate(task.scheduled_date) ? task.scheduled_date : null;
  const deadline = isIsoDate(task.deadline_date) ? task.deadline_date : null;
  const anchor = scheduled ?? deadline ?? todayISO;
  const next = nextOccurrenceAfter(rule, anchor, todayISO);
  if (!next) return null;

  if (scheduled) {
    return {
      scheduled_date: next,
      deadline_date: deadline ? addDaysISO(deadline, daysBetweenISO(scheduled, next)) : null,
    };
  }
  if (deadline) return { scheduled_date: null, deadline_date: next };
  return { scheduled_date: next, deadline_date: null };
}

/**
 * Human-readable summary of an RRULE string for UI display.
 */
export function formatRrule(rrule: string): string {
  const parts: Record<string, string> = {};
  for (const part of rrule.split(";")) {
    const [k, v] = part.split("=");
    parts[k] = v;
  }

  const interval = parts.INTERVAL ? parseInt(parts.INTERVAL, 10) : 1;
  const freq = parts.FREQ;
  const byday = parts.BYDAY?.split(",") ?? [];

  if (freq === "DAILY") return interval === 1 ? "Daily" : `Every ${interval} days`;
  if (freq === "WEEKLY") {
    if (byday.length > 0) {
      const dayNames = byday.map(
        (d) =>
          ({ MO: "Mon", TU: "Tue", WE: "Wed", TH: "Thu", FR: "Fri", SA: "Sat", SU: "Sun" })[
            d
          ] ?? d
      );
      // weekdays
      const isWeekdays =
        byday.length === 5 &&
        byday.every((d) => ["MO", "TU", "WE", "TH", "FR"].includes(d));
      if (isWeekdays) return "Weekdays";
      const isWeekend =
        byday.length === 2 && byday.includes("SA") && byday.includes("SU");
      if (isWeekend) return "Weekends";
      return interval === 1
        ? dayNames.join(", ")
        : `Every ${interval}w on ${dayNames.join(", ")}`;
    }
    return interval === 1 ? "Weekly" : `Every ${interval} weeks`;
  }
  if (freq === "MONTHLY")
    return interval === 1 ? "Monthly" : `Every ${interval} months`;
  if (freq === "YEARLY")
    return interval === 1 ? "Yearly" : `Every ${interval} years`;
  return rrule;
}

/**
 * A rule the way it reads after "Repeats": "daily", "every 2 weeks",
 * "Mon, Wed, Fri". Day names keep their capital. A rule `formatRrule` cannot
 * put into words reads "custom".
 */
export function repeatPhrase(rule: string): string {
  const label = formatRrule(rule);
  if (label === rule) return "custom";
  if (/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/.test(label)) return label;
  return label.charAt(0).toLowerCase() + label.slice(1);
}
