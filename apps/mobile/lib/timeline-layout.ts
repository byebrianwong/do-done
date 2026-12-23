/**
 * The maths behind the Agenda tab's timeline: which tasks and events go on a
 * day, where each block sits on the time axis, how overlapping blocks share a
 * column, and where a dragged block lands.
 *
 * Pure, so the node suite covers it. `apps/mobile` has no renderer, so this is
 * the only part of the timeline CI can check. The components in
 * `components/timeline/` only draw what this returns. The functions a drag or
 * a swipe calls per frame carry a `'worklet'` directive so they run on the UI
 * thread; under vitest the directive is an inert string.
 *
 * Times are minutes since local midnight throughout. A task's time is its
 * `scheduled_time` ("HH:MM"). An event's time is the clock part of its RFC3339
 * string, which the fetch already resolved in the device's zone, the same
 * basis `calendarEventsOnDay` uses to pick its day.
 */
import { parseHex, toHex } from './theme';
import {
  parseTaskClock,
  type CalendarEvent,
  type Task,
} from '@do-done/shared';

export const DAY_MINUTES = 24 * 60;

/** Height of one hour on the axis at the default text size, in points. */
export const HOUR_HEIGHT = 56;

/** The largest text the grid grows for. Past this its text stops growing too. */
export const GRID_MAX_FONT_SCALE = 2;

/** The phone's text size, held to the range the grid is drawn for. */
function gridScale(fontScale: number): number {
  return Math.min(Math.max(fontScale, 1), GRID_MAX_FONT_SCALE);
}

/**
 * Height of one hour for the phone's text size.
 *
 * It was a fixed 56, so a 30-minute block had room for one line at the default
 * size and cut its title off from about 1.3×. The whole axis grows rather than
 * the short blocks alone: a short block drawn longer than its time would run
 * into the next one, and `layoutOverlaps` would halve both their widths.
 */
export function hourHeightFor(fontScale: number): number {
  return Math.round(HOUR_HEIGHT * gridScale(fontScale));
}

/** A task with a time and no estimate is drawn this long. */
export const DEFAULT_TASK_MINUTES = 30;

/**
 * The shortest block drawn, in minutes. A 5-minute event is still a block you
 * can read a title in and tap. Overlap is judged on this drawn length, not the
 * real one, so two short blocks that would draw on top of each other share the
 * width instead.
 */
export const MIN_BLOCK_MINUTES = 25;

/**
 * From this length a block has room for a second line of title and its time.
 * In minutes, not points: the axis and the text grow together, so the answer
 * is the same at every text size.
 */
export const TALL_BLOCK_MINUTES = 43;

/** A drag moves a block in steps of this many minutes. */
export const DRAG_SNAP_MINUTES = 15;

// ─── Axis ────────────────────────────────────────────────────
//
// `hourHeight` has no default below. It depends on the phone's text size, and a
// caller that left it out would be right at the default size and wrong at any
// other: a drop would land at a different time than the one on screen.

export function minutesToY(minutes: number, hourHeight: number): number {
  'worklet';
  return (minutes / 60) * hourHeight;
}

export function yToMinutes(y: number, hourHeight: number): number {
  'worklet';
  return (y / hourHeight) * 60;
}

/** Minutes since midnight for a Date, in the device's zone. */
export function clockMinutes(date: Date): number {
  return date.getHours() * 60 + date.getMinutes();
}

/** "09:30" for 570. What a drop writes to `scheduled_time`. */
export function formatClock(minutes: number): string {
  const m = Math.max(0, Math.min(DAY_MINUTES - 1, Math.round(minutes)));
  const hh = Math.floor(m / 60);
  const mm = m % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/** Space between a gutter label and the first column. */
export const GUTTER_PADDING = 6;

/** What "Anytime" needs at the default text size, with a little to spare. */
const GUTTER_LABEL_WIDTH = 42;

/**
 * How wide the column of hours is, for the phone's text size.
 *
 * It was a fixed 48. "Anytime" is the longest label in it, and from about 1.15×
 * text it broke across two lines in the middle of the word.
 */
export function gutterWidth(fontScale: number): number {
  return Math.round(GUTTER_LABEL_WIDTH * gridScale(fontScale)) + GUTTER_PADDING;
}

/** "9 AM", "12 PM", for the hour gutter. */
export function hourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "9:30 AM", for a block's subtitle and the drag label. */
export function clockLabel(minutes: number): string {
  const m = ((Math.round(minutes) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  const hh = Math.floor(m / 60);
  const mm = m % 60;
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  const suffix = hh < 12 ? 'AM' : 'PM';
  return mm === 0
    ? `${h12} ${suffix}`
    : `${h12}:${String(mm).padStart(2, '0')} ${suffix}`;
}

// ─── Days ────────────────────────────────────────────────────

/** Local YYYY-MM-DD `n` days after `dayISO`, by calendar parts. */
export function shiftDay(dayISO: string, n: number): string {
  const [y, m, d] = dayISO.split('-').map(Number);
  const date = new Date(y, m - 1, d + n);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${mm}-${dd}`;
}

/** The `count` consecutive days starting at `start`. */
export function visibleDays(start: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => shiftDay(start, i));
}

// ─── What goes on a day ──────────────────────────────────────

export type TimedItem =
  | { kind: 'task'; id: string; start: number; end: number; task: Task }
  | {
      kind: 'event';
      id: string;
      start: number;
      end: number;
      event: CalendarEvent;
      /** The event began before this day; the block is its continuation. */
      continued: boolean;
    };

export type AllDayItem =
  | { kind: 'task'; id: string; task: Task; deadline: boolean }
  | { kind: 'event'; id: string; event: CalendarEvent };

export interface DayContent {
  day: string;
  timed: TimedItem[];
  allDay: AllDayItem[];
}

/** Done and cancelled tasks leave the timeline, as they leave the lists. */
function isOpen(task: Task): boolean {
  return task.status !== 'done' && task.status !== 'cancelled';
}

/**
 * A task's span on its scheduled day, or null when it has no usable time.
 * Its length is the estimate (`duration_minutes`), or 30 minutes without one.
 * A task that would run past midnight is cut at midnight.
 */
export function taskSpan(task: Task): { start: number; end: number } | null {
  const clock = parseTaskClock(task.scheduled_time);
  if (!clock) return null;
  const start = clock.hour * 60 + clock.minute;
  const length = task.duration_minutes ?? DEFAULT_TASK_MINUTES;
  return { start, end: Math.min(DAY_MINUTES, start + Math.max(1, length)) };
}

function rfcDay(value: string): string {
  return value.slice(0, 10);
}

function rfcMinutes(value: string): number | null {
  const hh = Number(value.slice(11, 13));
  const mm = Number(value.slice(14, 16));
  if (Number.isNaN(hh) || Number.isNaN(mm)) return null;
  return hh * 60 + mm;
}

/**
 * A timed event's span on `day`, or null when it does not touch that day.
 *
 * An event that starts on `day` runs from its start to its end, cut at
 * midnight. An event that started earlier and is still going (an overnight
 * flight) is drawn from midnight. An event with no end is drawn an hour long.
 */
export function eventSpan(
  event: CalendarEvent,
  day: string
): { start: number; end: number; continued: boolean } | null {
  if (event.all_day || !event.start) return null;
  const startDay = rfcDay(event.start);
  const startMin = rfcMinutes(event.start);
  if (startMin === null) return null;

  const endDay = event.end ? rfcDay(event.end) : startDay;
  const endMin = event.end ? rfcMinutes(event.end) : startMin + 60;
  if (endMin === null) return null;

  if (startDay === day) {
    const end = endDay > day ? DAY_MINUTES : Math.min(DAY_MINUTES, endMin);
    return { start: startMin, end: Math.max(end, startMin + 1), continued: false };
  }
  // Started on an earlier day: on screen only while it is still running.
  if (startDay < day && (endDay > day || (endDay === day && endMin > 0))) {
    return { start: 0, end: endDay > day ? DAY_MINUTES : endMin, continued: true };
  }
  return null;
}

function allDayEventOnDay(event: CalendarEvent, day: string): boolean {
  return (
    event.all_day &&
    event.start_date !== null &&
    event.start_date <= day &&
    (event.end_date === null || day < event.end_date)
  );
}

/**
 * Sort the tasks and events onto one day.
 *
 * - A task scheduled on the day with a time is a block at that time.
 * - A task scheduled on the day with no time goes in the anytime strip.
 * - A task with no scheduled day and a deadline on the day goes in the strip,
 *   marked as a deadline. Its deadline time is not a plan, so it is not a block.
 * - All-day events go in the strip; timed events are blocks.
 */
export function dayContent(
  day: string,
  tasks: readonly Task[],
  events: readonly CalendarEvent[]
): DayContent {
  const timed: TimedItem[] = [];
  const allDay: AllDayItem[] = [];

  for (const e of events) {
    if (allDayEventOnDay(e, day)) {
      allDay.push({ kind: 'event', id: `event:${e.id}`, event: e });
      continue;
    }
    const span = eventSpan(e, day);
    if (span) {
      timed.push({ kind: 'event', id: `event:${e.id}`, event: e, ...span });
    }
  }

  for (const t of tasks) {
    if (!isOpen(t)) continue;
    if (t.scheduled_date === day) {
      const span = taskSpan(t);
      if (span) timed.push({ kind: 'task', id: t.id, task: t, ...span });
      else allDay.push({ kind: 'task', id: t.id, task: t, deadline: false });
    } else if (!t.scheduled_date && t.deadline_date === day) {
      allDay.push({ kind: 'task', id: t.id, task: t, deadline: true });
    }
  }

  // Events first in the strip: they are the fixed part of the day.
  allDay.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'event' ? -1 : 1;
    if (a.kind === 'event' && b.kind === 'event') {
      return a.event.title.localeCompare(b.event.title);
    }
    return 0;
  });

  return { day, timed, allDay };
}

/**
 * Every task, once, from the per-day caches.
 *
 * A task with a scheduled day and a different deadline day sits in two caches.
 * Keeping the first copy is safe because an optimistic patch writes every copy.
 * Merging before bucketing is also what moves a re-dated task at once: the old
 * day's cache already holds it with the new day, so it shows on the new day's
 * column before that day's refetch lands.
 */
export function mergeTaskLists(lists: readonly (readonly Task[] | undefined)[]): Task[] {
  const seen = new Map<string, Task>();
  for (const list of lists) {
    if (!list) continue;
    for (const t of list) if (!seen.has(t.id)) seen.set(t.id, t);
  }
  return [...seen.values()];
}

// ─── Overlap ─────────────────────────────────────────────────

export interface Placed<T extends { id: string; start: number; end: number }> {
  item: T;
  /** Which column of its group the block sits in, from 0. */
  column: number;
  /** How many columns its group is split into. */
  columns: number;
  /** How many columns it spans, from `column`. More than 1 when free space to its right allows. */
  span: number;
}

/**
 * Lay out blocks that overlap side by side.
 *
 * Blocks are taken in start order (longer first on a tie) and grouped into
 * clusters: runs where each block overlaps some block already in the run. In a
 * cluster each block takes the leftmost column free at its start, and every
 * block in the cluster splits the width by the cluster's column count. A block
 * then stretches right across columns no other block in the cluster uses while
 * it is on screen, so a lone long block beside two short ones is not left at a
 * third of the width for its whole length.
 *
 * Overlap is judged on the drawn length (at least `minMinutes`), so a block
 * drawn taller than its real length does not cover its neighbour.
 */
export function layoutOverlaps<T extends { id: string; start: number; end: number }>(
  items: readonly T[],
  minMinutes = MIN_BLOCK_MINUTES
): Placed<T>[] {
  const drawnEnd = (it: T) => Math.max(it.end, it.start + minMinutes);
  const sorted = [...items].sort(
    (a, b) =>
      a.start - b.start ||
      drawnEnd(b) - drawnEnd(a) ||
      a.id.localeCompare(b.id)
  );

  const out: Placed<T>[] = [];
  let cluster: { item: T; column: number }[] = [];
  let clusterEnd = -Infinity;
  // The drawn end of the last block in each column of the current cluster.
  let columnEnds: number[] = [];

  const flush = () => {
    const columns = columnEnds.length;
    for (const c of cluster) {
      let span = 1;
      // Stretch right while no block in a column to the right overlaps this one.
      for (let col = c.column + 1; col < columns; col++) {
        const blocked = cluster.some(
          (o) =>
            o.column === col &&
            o.item.start < drawnEnd(c.item) &&
            c.item.start < drawnEnd(o.item)
        );
        if (blocked) break;
        span++;
      }
      out.push({ item: c.item, column: c.column, columns, span });
    }
    cluster = [];
    columnEnds = [];
    clusterEnd = -Infinity;
  };

  for (const it of sorted) {
    if (it.start >= clusterEnd) flush();
    let column = columnEnds.findIndex((end) => end <= it.start);
    if (column === -1) {
      column = columnEnds.length;
      columnEnds.push(drawnEnd(it));
    } else {
      columnEnds[column] = drawnEnd(it);
    }
    cluster.push({ item: it, column });
    clusterEnd = Math.max(clusterEnd, drawnEnd(it));
  }
  flush();
  return out;
}

/** Where a placed block is drawn, as fractions of the column width and points down. */
export interface BlockFrame {
  top: number;
  height: number;
  /** 0–1, from the column's left edge. */
  left: number;
  /** 0–1 of the column's width. */
  width: number;
  /** Room for a second line of title and the time. */
  tall: boolean;
}

export function blockFrame(
  placed: Placed<{ id: string; start: number; end: number }>,
  hourHeight: number,
  minMinutes = MIN_BLOCK_MINUTES
): BlockFrame {
  const { item, column, columns, span } = placed;
  // Not cut at midnight. An 11:50 PM task had 10 minutes of height left, too
  // little for its title. There is empty space under the last hour to run into.
  const length = Math.max(item.end - item.start, minMinutes);
  return {
    top: minutesToY(item.start, hourHeight),
    height: minutesToY(length, hourHeight),
    left: column / columns,
    width: span / columns,
    tall: length >= TALL_BLOCK_MINUTES,
  };
}

/**
 * A block's fill: its colour mixed `amount` of the way over the column's
 * ground. Opaque, so a block never shows grid lines through it, and computed
 * from the ground so the same 14% reads as a tint in both schemes. Returns the
 * ground when either colour is not `#rrggbb`.
 */
export function blockTint(color: string, ground: string, amount: number): string {
  const fg = parseHex(color);
  const bg = parseHex(ground);
  if (!fg || !bg) return ground;
  return toHex([
    bg[0] + (fg[0] - bg[0]) * amount,
    bg[1] + (fg[1] - bg[1]) * amount,
    bg[2] + (fg[2] - bg[2]) * amount,
  ]);
}

// ─── Scrolling ───────────────────────────────────────────────

/**
 * Where the timeline opens, as a scroll offset.
 *
 * On a range that includes today it opens with now a third of the way down,
 * so the next few hours are what fills the screen. On any other range it opens
 * an hour before the first block, or at 8 AM on a day with none.
 */
export function initialScrollY(input: {
  nowMinutes: number | null;
  firstStart: number | null;
  viewportHeight: number;
  hourHeight: number;
}): number {
  const { hourHeight } = input;
  const content = minutesToY(DAY_MINUTES, hourHeight);
  const maxY = Math.max(0, content - input.viewportHeight);
  let target: number;
  if (input.nowMinutes !== null) {
    target = minutesToY(input.nowMinutes, hourHeight) - input.viewportHeight / 3;
  } else if (input.firstStart !== null) {
    target = minutesToY(Math.max(0, input.firstStart - 60), hourHeight);
  } else {
    target = minutesToY(8 * 60, hourHeight);
  }
  return Math.round(Math.max(0, Math.min(maxY, target)));
}

// ─── Gestures ────────────────────────────────────────────────

/**
 * Where a dragged task lands.
 *
 * The start moves by the finger's vertical travel, snapped to 15 minutes, and
 * kept inside the day so the whole block stays on it. In the multi-day view the
 * horizontal travel picks the column, clamped to the ones on screen.
 * `moved` is false when the drop lands where the block started, which writes
 * nothing.
 */
export function dropTarget(input: {
  start: number;
  length: number;
  dy: number;
  dx: number;
  dayIndex: number;
  dayCount: number;
  columnWidth: number;
  hourHeight: number;
  snap?: number;
}): { start: number; dayIndex: number; moved: boolean } {
  'worklet';
  const { hourHeight } = input;
  const snap = input.snap ?? DRAG_SNAP_MINUTES;
  const raw = input.start + yToMinutes(input.dy, hourHeight);
  const snapped = Math.round(raw / snap) * snap;
  const latest = Math.max(0, DAY_MINUTES - Math.max(input.length, snap));
  const start = Math.max(0, Math.min(latest, snapped));
  const shift =
    input.dayCount > 1 && input.columnWidth > 0
      ? Math.round(input.dx / input.columnWidth)
      : 0;
  const dayIndex = Math.max(0, Math.min(input.dayCount - 1, input.dayIndex + shift));
  return {
    start,
    dayIndex,
    moved: start !== input.start || dayIndex !== input.dayIndex,
  };
}

/** A horizontal swipe is a page turn past this share of the width, or a fling. */
export const SWIPE_DISTANCE_RATIO = 0.22;
export const SWIPE_VELOCITY = 600;

/**
 * Which way a released horizontal swipe turns the page: +1 for the next days
 * (finger moved left), -1 for the previous, 0 to stay. Pages by the number of
 * days on screen, so the 3-day view moves a whole three days at a time.
 */
export function swipePage(input: {
  dx: number;
  vx: number;
  width: number;
}): -1 | 0 | 1 {
  'worklet';
  const { dx, vx, width } = input;
  const far = Math.abs(dx) > width * SWIPE_DISTANCE_RATIO;
  const fling = Math.abs(vx) > SWIPE_VELOCITY && Math.sign(vx) === Math.sign(dx);
  if (!far && !fling) return 0;
  if (dx === 0) return 0;
  return dx < 0 ? 1 : -1;
}
