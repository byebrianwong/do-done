/**
 * "Find a time": turning the web app's suggested slots into task fields.
 *
 * `/api/calendar/suggest-slots` returns up to three free windows inside the
 * user's focus hours over the next few days. Each slot carries `start`/`end`
 * as instants and, from servers with this change, `date`/`time` as wall-clock
 * values in the user's timezone. A task stores its scheduled day and time as
 * wall-clock values in that zone, so those are used as they are. An older
 * server sends only the instants, and those are read in the device's zone,
 * which is what web's version of this control has always done.
 *
 * Pure, so the node suite covers it.
 */

export interface SuggestedSlot {
  /** ISO instant. */
  start: string;
  /** ISO instant. */
  end: string;
  /** YYYY-MM-DD in the user's timezone. */
  date?: string;
  /** HH:MM in the user's timezone. */
  time?: string;
}

export interface SlotSuggestions {
  durationMinutes: number;
  slots: SuggestedSlot[];
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** The scheduled day and time a slot sets. Null for a slot that cannot be read. */
export function slotSchedule(
  slot: SuggestedSlot
): { scheduled_date: string; scheduled_time: string } | null {
  if (slot.date && slot.time && DATE_RE.test(slot.date) && TIME_RE.test(slot.time)) {
    return { scheduled_date: slot.date, scheduled_time: slot.time };
  }
  const d = new Date(slot.start);
  if (Number.isNaN(d.getTime())) return null;
  return {
    scheduled_date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    scheduled_time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

/**
 * The response body, checked. Slots that cannot be read are dropped rather
 * than shown as rows that do nothing.
 */
export function parseSuggestions(
  body: unknown,
  fallbackDuration: number
): SlotSuggestions {
  const b = (body && typeof body === 'object' ? body : {}) as Record<
    string,
    unknown
  >;
  const duration =
    typeof b.duration_minutes === 'number' && b.duration_minutes > 0
      ? b.duration_minutes
      : fallbackDuration;
  const raw = Array.isArray(b.slots) ? b.slots : [];
  const slots: SuggestedSlot[] = [];
  for (const s of raw) {
    if (!s || typeof s !== 'object') continue;
    const r = s as Record<string, unknown>;
    if (typeof r.start !== 'string' || typeof r.end !== 'string') continue;
    const slot: SuggestedSlot = { start: r.start, end: r.end };
    if (typeof r.date === 'string') slot.date = r.date;
    if (typeof r.time === 'string') slot.time = r.time;
    if (slotSchedule(slot)) slots.push(slot);
  }
  return { durationMinutes: duration, slots };
}

/**
 * The fields picking a slot writes. The duration is written too, because the
 * slot was sized for it: a task with no estimate was given the default, and
 * leaving it unset would put a 30-minute hole on the calendar under a task
 * that claims none.
 */
export function slotPatch(
  slot: SuggestedSlot,
  durationMinutes: number
): {
  scheduled_date: string;
  scheduled_time: string;
  duration_minutes: number;
} | null {
  const s = slotSchedule(slot);
  return s ? { ...s, duration_minutes: durationMinutes } : null;
}
