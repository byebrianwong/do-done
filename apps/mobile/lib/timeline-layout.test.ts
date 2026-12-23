import { describe, expect, it } from 'vitest';
import type { CalendarEvent, Task } from '@do-done/shared';

import {
  DAY_MINUTES,
  HOUR_HEIGHT,
  MIN_BLOCK_MINUTES,
  TALL_BLOCK_MINUTES,
  blockFrame,
  blockTint,
  clockLabel,
  dayContent,
  dropTarget,
  eventSpan,
  formatClock,
  gutterWidth,
  hourHeightFor,
  hourLabel,
  initialScrollY,
  layoutOverlaps,
  mergeTaskLists,
  minutesToY,
  shiftDay,
  swipePage,
  taskSpan,
  visibleDays,
  yToMinutes,
} from './timeline-layout';

function task(over: Partial<Task> & { id: string }): Task {
  return {
    user_id: 'u',
    title: over.id,
    description: null,
    status: 'not_started',
    priority: 'p4',
    scheduled_date: null,
    scheduled_time: null,
    deadline_date: null,
    deadline_time: null,
    duration_minutes: null,
    project_id: null,
    parent_id: null,
    tags: [],
    ...over,
  } as unknown as Task;
}

function event(over: Partial<CalendarEvent> & { id: string }): CalendarEvent {
  return {
    calendar_id: 'c',
    calendar_name: null,
    color: null,
    title: over.id,
    all_day: false,
    start_date: null,
    end_date: null,
    start: null,
    end: null,
    location: null,
    html_link: null,
    ...over,
  };
}

/** The axis at the default text size, for the tests that are not about it. */
const hourHeight = HOUR_HEIGHT;
const toY = (minutes: number) => minutesToY(minutes, hourHeight);

const span = (id: string, start: number, end: number) => ({ id, start, end });

describe('axis', () => {
  it('maps minutes to points and back', () => {
    expect(minutesToY(60, 56)).toBe(56);
    expect(minutesToY(90, 40)).toBe(60);
    expect(yToMinutes(112, 56)).toBe(120);
  });

  it('widens the hour column with the text, so its labels stay on one line', () => {
    expect(gutterWidth(1)).toBe(48);
    expect(gutterWidth(1.5)).toBe(69);
    // Small text keeps the default column, and very large text stops at 2×.
    expect(gutterWidth(0.85)).toBe(48);
    expect(gutterWidth(3)).toBe(gutterWidth(2));
  });

  it('makes the hours taller with the text, up to 2×', () => {
    expect(hourHeightFor(1)).toBe(HOUR_HEIGHT);
    expect(hourHeightFor(1.5)).toBe(HOUR_HEIGHT * 1.5);
    expect(hourHeightFor(0.85)).toBe(HOUR_HEIGHT);
    expect(hourHeightFor(3)).toBe(HOUR_HEIGHT * 2);
  });

  it('formats clocks for writing and reading', () => {
    expect(formatClock(570)).toBe('09:30');
    expect(formatClock(0)).toBe('00:00');
    expect(formatClock(DAY_MINUTES + 30)).toBe('23:59');
    expect(hourLabel(0)).toBe('12 AM');
    expect(hourLabel(12)).toBe('12 PM');
    expect(hourLabel(15)).toBe('3 PM');
    expect(clockLabel(570)).toBe('9:30 AM');
    expect(clockLabel(780)).toBe('1 PM');
  });

  it('shifts days across month and year ends', () => {
    expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftDay('2026-03-01', -1)).toBe('2026-02-28');
    expect(visibleDays('2026-12-30', 3)).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
    ]);
  });
});

describe('taskSpan', () => {
  it('uses the estimate, or 30 minutes without one', () => {
    expect(taskSpan(task({ id: 'a', scheduled_time: '09:00', duration_minutes: 90 }))).toEqual({
      start: 540,
      end: 630,
    });
    expect(taskSpan(task({ id: 'b', scheduled_time: '09:00' }))).toEqual({
      start: 540,
      end: 570,
    });
  });

  it('reads a time with seconds, which the calendar pull writes', () => {
    expect(taskSpan(task({ id: 'a', scheduled_time: '14:15:00' }))?.start).toBe(855);
  });

  it('cuts a late task at midnight and ignores a bad time', () => {
    expect(
      taskSpan(task({ id: 'a', scheduled_time: '23:30', duration_minutes: 120 }))
    ).toEqual({ start: 1410, end: DAY_MINUTES });
    expect(taskSpan(task({ id: 'b', scheduled_time: 'soon' }))).toBeNull();
    expect(taskSpan(task({ id: 'c' }))).toBeNull();
  });
});

describe('eventSpan', () => {
  const day = '2026-12-05';

  it('places an event by its own clock', () => {
    const e = event({
      id: 'e',
      start: '2026-12-05T09:30:00-08:00',
      end: '2026-12-05T10:15:00-08:00',
    });
    expect(eventSpan(e, day)).toEqual({ start: 570, end: 615, continued: false });
  });

  it('cuts an overnight event at midnight and continues it the next day', () => {
    const e = event({
      id: 'e',
      start: '2026-12-05T22:00:00-08:00',
      end: '2026-12-06T02:00:00-08:00',
    });
    expect(eventSpan(e, day)).toEqual({ start: 1320, end: DAY_MINUTES, continued: false });
    expect(eventSpan(e, '2026-12-06')).toEqual({ start: 0, end: 120, continued: true });
    expect(eventSpan(e, '2026-12-07')).toBeNull();
  });

  it('does not continue an event that ends exactly at midnight', () => {
    const e = event({
      id: 'e',
      start: '2026-12-05T23:00:00-08:00',
      end: '2026-12-06T00:00:00-08:00',
    });
    expect(eventSpan(e, '2026-12-06')).toBeNull();
  });

  it('draws an event with no end an hour long', () => {
    const e = event({ id: 'e', start: '2026-12-05T08:00:00-08:00' });
    expect(eventSpan(e, day)).toEqual({ start: 480, end: 540, continued: false });
  });
});

describe('dayContent', () => {
  const day = '2026-12-05';

  it('splits a day into blocks and the anytime strip', () => {
    const content = dayContent(
      day,
      [
        task({ id: 'timed', scheduled_date: day, scheduled_time: '10:00' }),
        task({ id: 'anytime', scheduled_date: day }),
        task({ id: 'deadline', deadline_date: day, deadline_time: '17:00' }),
        task({ id: 'other-day', scheduled_date: '2026-12-06', scheduled_time: '10:00' }),
        task({ id: 'done', scheduled_date: day, status: 'done' }),
        // Scheduled elsewhere, deadline today: it belongs to its scheduled day.
        task({ id: 'planned-earlier', scheduled_date: '2026-12-04', deadline_date: day }),
      ],
      [
        event({ id: 'allday', all_day: true, start_date: day, end_date: '2026-12-06' }),
        event({ id: 'meeting', start: `${day}T11:00:00-08:00`, end: `${day}T12:00:00-08:00` }),
      ]
    );
    expect(content.timed.map((t) => t.id).sort()).toEqual(['event:meeting', 'timed']);
    expect(content.allDay.map((t) => t.id)).toEqual(['event:allday', 'anytime', 'deadline']);
    const deadline = content.allDay.find((a) => a.id === 'deadline');
    expect(deadline?.kind === 'task' && deadline.deadline).toBe(true);
  });

  it('respects the end-exclusive all-day convention', () => {
    const e = event({ id: 'trip', all_day: true, start_date: '2026-12-04', end_date: day });
    expect(dayContent(day, [], [e]).allDay).toEqual([]);
    expect(dayContent('2026-12-04', [], [e]).allDay).toHaveLength(1);
  });
});

describe('mergeTaskLists', () => {
  it('keeps one copy of a task found in two days', () => {
    const a = task({ id: 'a' });
    const merged = mergeTaskLists([[a], undefined, [a, task({ id: 'b' })]]);
    expect(merged.map((t) => t.id)).toEqual(['a', 'b']);
  });
});

describe('layoutOverlaps', () => {
  const byId = (placed: ReturnType<typeof layoutOverlaps>) =>
    Object.fromEntries(placed.map((p) => [p.item.id, p]));

  it('gives a lone block the full width', () => {
    const [p] = layoutOverlaps([span('a', 60, 120)]);
    expect(p).toMatchObject({ column: 0, columns: 1, span: 1 });
  });

  it('puts two overlapping blocks side by side', () => {
    const p = byId(layoutOverlaps([span('a', 60, 120), span('b', 90, 150)]));
    expect(p.a).toMatchObject({ column: 0, columns: 2 });
    expect(p.b).toMatchObject({ column: 1, columns: 2 });
  });

  it('does not treat touching blocks as overlapping', () => {
    const p = byId(layoutOverlaps([span('a', 60, 120), span('b', 120, 180)]));
    expect(p.a.columns).toBe(1);
    expect(p.b.columns).toBe(1);
  });

  it('reuses a column once it is free', () => {
    // a long, b and c one after the other beside it: two columns, not three.
    const p = byId(
      layoutOverlaps([span('a', 60, 240), span('b', 60, 120), span('c', 150, 210)])
    );
    expect(p.a.columns).toBe(2);
    expect(p.b.column).toBe(1);
    expect(p.c.column).toBe(1);
  });

  it('stretches a block into columns nobody uses beside it', () => {
    // a overlaps b, b overlaps c, a and c do not meet. Three columns are not
    // needed at once anywhere, but d sits beside all three.
    const p = byId(
      layoutOverlaps([
        span('a', 0, 100),
        span('b', 0, 300),
        span('c', 0, 50),
        span('d', 200, 260),
      ])
    );
    expect(p.b.column).toBe(0); // longest first on a tie
    expect(p.a.columns).toBe(3);
    // d starts after a and c have ended, so it takes column 1 and spreads into 2.
    expect(p.d).toMatchObject({ column: 1, span: 2 });
  });

  it('judges overlap on the drawn length of a short block', () => {
    // A 5-minute event is drawn 25 minutes tall, so the next one shares the row.
    const p = byId(layoutOverlaps([span('a', 60, 65), span('b', 75, 90)]));
    expect(p.a.columns).toBe(2);
    const loose = byId(layoutOverlaps([span('a', 60, 65), span('b', 75, 90)], 5));
    expect(loose.a.columns).toBe(1);
  });

  it('starts a new group once a gap opens', () => {
    const p = byId(
      layoutOverlaps([span('a', 0, 60), span('b', 30, 90), span('c', 120, 180)])
    );
    expect(p.c).toMatchObject({ column: 0, columns: 1 });
  });
});

describe('blockFrame', () => {
  const alone = { column: 0, columns: 1, span: 1 };

  it('turns a placed block into a frame', () => {
    const frame = blockFrame(
      { item: span('a', 60, 90), column: 1, columns: 2, span: 1 },
      hourHeight
    );
    expect(frame).toEqual({
      top: HOUR_HEIGHT,
      height: HOUR_HEIGHT / 2,
      left: 0.5,
      width: 0.5,
      tall: false,
    });
  });

  it('draws a short block at the minimum height, at the end of the day too', () => {
    const height = (start: number, end: number) =>
      blockFrame({ item: span('a', start, end), ...alone }, hourHeight).height;
    expect(height(0, 5)).toBe(toY(MIN_BLOCK_MINUTES));
    expect(height(DAY_MINUTES - 10, DAY_MINUTES)).toBe(toY(MIN_BLOCK_MINUTES));
  });

  it('fits a line of title in the shortest block at every text size', () => {
    // From the block components: a 13pt title, an event's 1.5pt border on both
    // edges, and the 2pt gap below the block. A short block has no padding.
    const chrome = 2 * 1.5 + 2;
    for (const fontScale of [0.85, 1, 1.15, 1.3, 1.5, 1.8, 2, 3.1]) {
      const { height } = blockFrame(
        { item: span('a', 540, 545), ...alone },
        hourHeightFor(fontScale)
      );
      const line = 13 * 1.2 * Math.min(fontScale, 2);
      expect(height - chrome, `at ${fontScale}×`).toBeGreaterThanOrEqual(line);
    }
  });

  it('decides on a second line by the block\'s length, not its points', () => {
    for (const fontScale of [1, 1.5, 2]) {
      const tall = (minutes: number) =>
        blockFrame(
          { item: span('a', 540, 540 + minutes), ...alone },
          hourHeightFor(fontScale)
        ).tall;
      expect(tall(30)).toBe(false);
      expect(tall(TALL_BLOCK_MINUTES)).toBe(true);
    }
  });
});

describe('blockTint', () => {
  it('mixes the colour over the ground', () => {
    expect(blockTint('#ff0000', '#ffffff', 0)).toBe('#ffffff');
    expect(blockTint('#ff0000', '#ffffff', 1)).toBe('#ff0000');
    expect(blockTint('#000000', '#ffffff', 0.5)).toBe('#808080');
  });

  it('falls back to the ground for a colour it cannot read', () => {
    expect(blockTint('red', '#191b22', 0.2)).toBe('#191b22');
  });
});

describe('initialScrollY', () => {
  const viewportHeight = 600;

  it('puts now a third of the way down', () => {
    expect(
      initialScrollY({ nowMinutes: 14 * 60, firstStart: null, viewportHeight, hourHeight })
    ).toBe(Math.round(toY(14 * 60) - 200));
  });

  it('opens an hour before the first block on another day', () => {
    expect(
      initialScrollY({ nowMinutes: null, firstStart: 10 * 60, viewportHeight, hourHeight })
    ).toBe(toY(9 * 60));
  });

  it('opens at 8 AM on an empty day, and never past the end', () => {
    expect(initialScrollY({ nowMinutes: null, firstStart: null, viewportHeight, hourHeight })).toBe(
      toY(8 * 60)
    );
    expect(
      initialScrollY({ nowMinutes: 23 * 60 + 50, firstStart: null, viewportHeight, hourHeight })
    ).toBe(toY(DAY_MINUTES) - viewportHeight);
    expect(initialScrollY({ nowMinutes: 10, firstStart: null, viewportHeight, hourHeight })).toBe(0);
  });
});

describe('dropTarget', () => {
  const base = {
    start: 9 * 60,
    length: 30,
    dx: 0,
    dayIndex: 0,
    dayCount: 1,
    columnWidth: 100,
    hourHeight,
  };

  it('snaps the travel to 15 minutes', () => {
    expect(dropTarget({ ...base, dy: toY(37) })).toEqual({
      start: 9 * 60 + 30,
      dayIndex: 0,
      moved: true,
    });
  });

  it('lands on the time under the finger at a larger text size', () => {
    const tallHour = hourHeightFor(1.5);
    const dy = minutesToY(60, tallHour);
    expect(dropTarget({ ...base, dy, hourHeight: tallHour }).start).toBe(10 * 60);
  });

  it('writes nothing for a drop where it started', () => {
    expect(dropTarget({ ...base, dy: toY(5) }).moved).toBe(false);
  });

  it('keeps the whole block on the day', () => {
    expect(dropTarget({ ...base, dy: -toY(600) }).start).toBe(0);
    expect(dropTarget({ ...base, length: 90, dy: toY(2000) }).start).toBe(
      DAY_MINUTES - 90
    );
  });

  it('moves between columns in the multi-day view only', () => {
    expect(dropTarget({ ...base, dy: 0, dx: 160, dayCount: 3 }).dayIndex).toBe(2);
    expect(dropTarget({ ...base, dy: 0, dx: 900, dayCount: 3 }).dayIndex).toBe(2);
    expect(dropTarget({ ...base, dy: 0, dx: -40, dayIndex: 1, dayCount: 3 }).dayIndex).toBe(1);
    expect(dropTarget({ ...base, dy: 0, dx: 160, dayCount: 1 }).dayIndex).toBe(0);
  });
});

describe('swipePage', () => {
  const width = 400;
  it('turns forward on a left swipe and back on a right one', () => {
    expect(swipePage({ dx: -120, vx: 0, width })).toBe(1);
    expect(swipePage({ dx: 120, vx: 0, width })).toBe(-1);
  });

  it('stays for a short drag, and turns for a short fling', () => {
    expect(swipePage({ dx: -40, vx: -100, width })).toBe(0);
    expect(swipePage({ dx: -40, vx: -900, width })).toBe(1);
    // A fling back against the drag cancels it.
    expect(swipePage({ dx: -40, vx: 900, width })).toBe(0);
  });
});
