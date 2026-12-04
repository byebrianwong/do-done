"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  DndContext,
  useSensor,
  useSensors,
  useDraggable,
  useDroppable,
  type DragEndEvent,
  type DragOverEvent,
} from "@dnd-kit/core";
import {
  ModalAwareMouseSensor,
  ModalAwareTouchSensor,
} from "@/lib/dnd-sensors";
import type { CalendarEvent, Task, Project } from "@do-done/shared";
import {
  PRIORITY_CONFIG,
  datesBetweenLocalISO,
  formatRelativeDay,
  groupCalendarEventsByDay,
  todayLocalISO,
} from "@do-done/shared";
import { taskDate } from "@do-done/api-client";
import { getClientTasksApi } from "@/lib/supabase/tasks-client";
import { useTasksHeldForEditing } from "@/lib/task-editing-hold";
import {
  EVENT_FALLBACK_COLOR,
  eventClockMinutes,
  formatEventTime,
} from "./calendar-event-item";
import { LinkifiedText, NO_LINK_NAV_WHILE_DRAGGING } from "./linkified-text";

interface WeekViewProps {
  weekStart: string; // local YYYY-MM-DD (Monday)
  tasks: Task[];
  projects: Project[];
  /** Google Calendar events overlapping the week (read-only overlay). */
  events?: CalendarEvent[];
}

const HOUR_START = 6;
const HOUR_END = 22; // exclusive
const HOUR_HEIGHT = 48; // px
const MIN_PER_PX = 60 / HOUR_HEIGHT;

export function WeekView({
  weekStart,
  tasks,
  projects,
  events = [],
}: WeekViewProps) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  // A task whose editor is open holds its place in the week, even once a save
  // has moved it off this week — the modal is rendered by the row.
  const weekTasks = useTasksHeldForEditing(tasks);
  const [localTasks, setLocalTasks] = useState(weekTasks);
  useEffect(() => setLocalTasks(weekTasks), [weekTasks]);
  // Mouse drags start after a small move (distinguishes click from drag).
  // Touch drags start after a short press so a normal swipe scrolls the
  // (horizontally scrollable) week grid instead of grabbing a task.
  const sensors = useSensors(
    useSensor(ModalAwareMouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(ModalAwareTouchSensor, {
      activationConstraint: { delay: 180, tolerance: 8 },
    })
  );

  // Parse as LOCAL midnight, not `new Date(weekStart)` — a bare YYYY-MM-DD is
  // parsed as UTC midnight, which shifts every day (and breaks the "today"
  // highlight, since the day cells would no longer sit on local midnight).
  const start = useMemo(() => new Date(`${weekStart}T00:00:00`), [weekStart]);
  const days = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start);
      d.setDate(d.getDate() + i);
      return d;
    });
  }, [start]);

  const projectColors = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of projects) m.set(p.id, p.color);
    return m;
  }, [projects]);

  // Bucket once per events change — DayColumn re-renders every drag frame and
  // shouldn't re-scan the whole events array 7 times each time.
  const eventsByDay = useMemo(() => groupCalendarEventsByDay(events), [events]);

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayKey = todayLocalISO(today);

  // The day currently under a dragged task. While it's set, the columns from
  // today up to it are tinted as a runway — the same "how far out am I putting
  // this" reading the task editor's calendar gives, applied to the drop.
  const [dragOverDate, setDragOverDate] = useState<string | null>(null);
  const dragSpan = useMemo(() => {
    if (!dragOverDate || dragOverDate <= todayKey) return new Set<string>();
    return new Set(datesBetweenLocalISO(todayKey, dragOverDate));
  }, [dragOverDate, todayKey]);

  const prevWeekHref = (() => {
    const d = new Date(start);
    d.setDate(d.getDate() - 7);
    return `/calendar?week=${todayLocalISO(d)}`;
  })();
  const nextWeekHref = (() => {
    const d = new Date(start);
    d.setDate(d.getDate() + 7);
    return `/calendar?week=${todayLocalISO(d)}`;
  })();

  const monthLabel = start.toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });

  function handleDragOver(e: DragOverEvent) {
    setDragOverDate(e.over ? String(e.over.id) : null);
  }

  async function handleDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    setDragOverDate(null);
    if (!over) return;
    const taskId = String(active.id);
    const targetDate = String(over.id);
    const task = localTasks.find((t) => t.id === taskId);
    if (!task) return;
    // Move = update whichever date controls scheduling. scheduled_date takes
    // precedence (matches taskDate()); if the task uses deadline_date only,
    // shift that instead.
    const usesScheduled = task.scheduled_date !== null;
    const current = usesScheduled ? task.scheduled_date : task.deadline_date;
    if (current === targetDate) return;
    const patch = usesScheduled
      ? { scheduled_date: targetDate }
      : { deadline_date: targetDate };
    const next = localTasks.map((t) =>
      t.id === taskId ? { ...t, ...patch } : t
    );
    setLocalTasks(next);
    const api = await getClientTasksApi();
    const { error } = await api.update(taskId, patch);
    if (error) {
      console.error("Move failed:", error);
      setLocalTasks(localTasks);
      return;
    }
    startTransition(() => router.refresh());
  }

  return (
    <DndContext
      id="week-view-dnd"
      sensors={sensors}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setDragOverDate(null)}
    >
      <div>
        <div className="mb-4 flex items-center gap-3">
          <Link
            href={prevWeekHref}
            className="rounded-md border border-neutral-200 px-2 py-1 text-sm text-neutral-600 hover:bg-neutral-50 dark:border-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-900"
          >
            ←
          </Link>
          <h2 className="text-sm font-medium text-neutral-700 dark:text-neutral-300">
            {monthLabel}
          </h2>
          <Link
            href={nextWeekHref}
            className="rounded-md border border-neutral-200 px-2 py-1 text-sm text-neutral-600 hover:bg-neutral-50 dark:border-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-900"
          >
            →
          </Link>
          <Link
            href="/calendar"
            className="ml-auto rounded-md border border-neutral-200 px-3 py-1 text-xs text-neutral-600 hover:bg-neutral-50 dark:border-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-900"
          >
            Today
          </Link>
        </div>

        {/* On phones a 7-day grid can't fit; let it scroll horizontally with
            a sensible minimum column width instead of crushing each day. */}
        <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <div className="min-w-[640px]">
        <div className="grid grid-cols-[60px_repeat(7,minmax(0,1fr))] border-b border-neutral-200 dark:border-neutral-800">
          <div />
          {days.map((d) => {
            const key = todayLocalISO(d);
            const isToday = d.getTime() === today.getTime();
            const isDropTarget = dragOverDate === key;
            const inSpan = dragSpan.has(key);
            return (
              <div
                key={d.toISOString()}
                className={`px-2 pb-2 text-center transition-colors ${
                  isToday
                    ? "bg-indigo-500/[0.06] dark:bg-indigo-500/10"
                    : inSpan
                      ? "bg-indigo-500/[0.09] dark:bg-indigo-500/15"
                      : ""
                }`}
              >
                <div
                  className={`text-xs uppercase ${
                    isToday
                      ? "font-semibold text-indigo-500 dark:text-indigo-400"
                      : "text-neutral-400"
                  }`}
                >
                  {d.toLocaleDateString("en-US", { weekday: "short" })}
                </div>
                <div
                  className={`mt-1 inline-flex h-7 min-w-7 items-center justify-center rounded-full px-2 text-sm font-semibold ${
                    isToday
                      ? "bg-indigo-500 text-white"
                      : isDropTarget
                        ? "bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"
                        : "text-neutral-900 dark:text-neutral-100"
                  }`}
                >
                  {d.getDate()}
                </div>
                {/* Only while dragging: how far out this drop would schedule it. */}
                <div className="h-3 text-[10px] font-medium leading-3 text-indigo-500 dark:text-indigo-400">
                  {isDropTarget ? formatRelativeDay(key) : ""}
                </div>
              </div>
            );
          })}
        </div>

        {/* Two rows, and the day columns span both of them via `subgrid` (see
            DayColumn). Row 1 is the all-day band: one row across all seven
            days, so it is as tall as the busiest day and every column's hour
            grid — row 2 — starts at the same y as the hour-label gutter.
            Sizing the strip per column instead pushed a busy day's grid down
            by a chip's height per chip, and its 9 AM block landed next to the
            1 PM label. */}
        <div className="grid grid-cols-[60px_repeat(7,minmax(0,1fr))] grid-rows-[auto_auto]">
          {/* The gutter's share of the all-day band: no labels, just the two
              rules that have to carry across it. */}
          <div
            style={{ gridColumn: 1, gridRow: 1 }}
            className="border-b border-r border-neutral-200 dark:border-neutral-800"
          />
          <div style={{ gridColumn: 1, gridRow: 2 }}>
            {Array.from({ length: HOUR_END - HOUR_START }, (_, i) => {
              const hour = HOUR_START + i;
              return (
                <div
                  key={hour}
                  className="relative border-r border-neutral-200 pr-2 text-right text-[11px] text-neutral-400 dark:border-neutral-800"
                  style={{ height: HOUR_HEIGHT }}
                >
                  <span className="absolute -top-1.5 right-2">
                    {hour === 0
                      ? "12 AM"
                      : hour < 12
                        ? `${hour} AM`
                        : hour === 12
                          ? "12 PM"
                          : `${hour - 12} PM`}
                  </span>
                </div>
              );
            })}
          </div>

          {days.map((d, i) => (
            <DayColumn
              key={d.toISOString()}
              column={i + 2}
              day={d}
              tasks={localTasks}
              events={eventsByDay.get(todayLocalISO(d)) ?? []}
              projectColors={projectColors}
              isToday={d.getTime() === today.getTime()}
              inDragSpan={dragSpan.has(todayLocalISO(d))}
            />
          ))}
        </div>
        </div>
        </div>
      </div>
    </DndContext>
  );
}

/**
 * The current-time line across today's column — the fastest way to read both
 * "which column is today" and "where am I in it".
 *
 * Mounted-only: the position comes from `new Date()`, so rendering it on the
 * server would hydrate against a different minute. Null until the effect runs,
 * then re-positioned every minute.
 */
function NowLine() {
  const [minutes, setMinutes] = useState<number | null>(null);

  useEffect(() => {
    const read = () => {
      const now = new Date();
      setMinutes(now.getHours() * 60 + now.getMinutes());
    };
    read();
    const id = setInterval(read, 60_000);
    return () => clearInterval(id);
  }, []);

  // Outside the rendered 6am–10pm window there's no row to pin it to.
  if (
    minutes === null ||
    minutes < HOUR_START * 60 ||
    minutes >= HOUR_END * 60
  ) {
    return null;
  }

  const top = (minutes - HOUR_START * 60) / MIN_PER_PX;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 z-20 flex items-center"
      style={{ top }}
    >
      <span className="-ml-[3px] h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500" />
      <span className="h-px flex-1 bg-indigo-500" />
    </div>
  );
}

/**
 * One day of the week grid: its all-day cell and its hour grid.
 *
 * The column spans both of the parent grid's rows and lays its two children
 * out on them with `grid-rows-subgrid` — so the all-day cell is sized by the
 * *week's* busiest day rather than its own contents, and the hour grid below
 * it starts at the parent's row-2 line no matter how many chips this day
 * holds. That shared origin is what `EventBlock`/`TaskBlock`'s absolute
 * positions are measured from.
 *
 * Keeping the column a single element is also what keeps it a single drop
 * target: `useDroppable` still covers the whole day, all-day band included.
 */
function DayColumn({
  column,
  day,
  tasks,
  events,
  projectColors,
  isToday,
  inDragSpan,
}: {
  /** 1-based grid column in the parent (the hour gutter is column 1). */
  column: number;
  day: Date;
  tasks: Task[];
  events: CalendarEvent[];
  projectColors: Map<string, string>;
  isToday: boolean;
  /** Between today and the day a task is being dragged onto. */
  inDragSpan: boolean;
}) {
  const dayKey = todayLocalISO(day); // local YYYY-MM-DD, matches stored scheduled_date
  const { setNodeRef, isOver } = useDroppable({ id: dayKey });

  // A task belongs to this day if its effective date (taskDate) lands here.
  const onThisDay = tasks.filter((t) => taskDate(t) === dayKey);
  // Tasks with a specific deadline_time and duration render as positioned blocks.
  const timed = onThisDay.filter(
    (t) =>
      t.deadline_time &&
      t.duration_minutes &&
      t.duration_minutes > 0
  );
  // Everything else (no deadline_time, or no duration) shows in the all-day strip.
  const allDay = onThisDay.filter((t) => !timed.includes(t));

  const allDayEvents = events.filter((e) => e.all_day);
  const timedEvents = events.filter((e) => !e.all_day);

  return (
    <div
      ref={setNodeRef}
      style={{ gridColumn: column, gridRow: "1 / span 2" }}
      // `grid-cols-[minmax(0,1fr)]`: without a column template this grid's one
      // column is `auto`, which grows to the widest word inside it. A long URL
      // in a task title then made the column wider than its day, and the chips
      // spilled over the next day instead of wrapping.
      className={`relative grid grid-cols-[minmax(0,1fr)] grid-rows-subgrid border-r border-neutral-200 transition-colors dark:border-neutral-800 ${
        isOver
          ? "bg-indigo-50/40 dark:bg-indigo-950/30"
          : isToday
            ? // Today needs to read as today all the way down the grid, not
              // just in the header pill — this is the column you scan for.
              "bg-indigo-500/[0.05] dark:bg-indigo-500/[0.08]"
            : inDragSpan
              ? "bg-indigo-500/[0.07] dark:bg-indigo-500/10"
              : ""
      }`}
    >
      {/* This day's cell in the shared all-day band. It stretches to the
          band's height, so its bottom rule lines up with every other day's. */}
      <div className="min-h-[28px] space-y-0.5 border-b border-neutral-200 bg-neutral-50/60 px-1 py-1 dark:border-neutral-800 dark:bg-neutral-900/40">
        {allDayEvents.map((event) => (
          <AllDayEventChip key={event.id} event={event} />
        ))}
        {allDay.map((task) => (
          <AllDayChip
            key={task.id}
            task={task}
            color={
              (task.project_id && projectColors.get(task.project_id)) ||
              PRIORITY_CONFIG[task.priority].color
            }
          />
        ))}
      </div>

      <div className="relative">
        {Array.from({ length: HOUR_END - HOUR_START }, (_, i) => (
          <div
            key={i}
            className="border-b border-neutral-100 dark:border-neutral-900"
            style={{ height: HOUR_HEIGHT }}
          />
        ))}

        {isToday ? <NowLine /> : null}

        {timedEvents.map((event) => (
          <EventBlock key={event.id} event={event} />
        ))}

        {timed.map((task) => (
          <TaskBlock
            key={task.id}
            task={task}
            color={
              (task.project_id && projectColors.get(task.project_id)) ||
              PRIORITY_CONFIG[task.priority].color
            }
          />
        ))}
      </div>
    </div>
  );
}

/**
 * A Google Calendar event in the all-day strip. Visually distinct from task
 * chips — dashed border instead of a solid fill — and links out to Google
 * Calendar rather than dragging (events are edited there, not here).
 */
function AllDayEventChip({ event }: { event: CalendarEvent }) {
  const color = event.color ?? EVENT_FALLBACK_COLOR;
  return (
    <a
      href={event.html_link ?? undefined}
      target="_blank"
      rel="noreferrer"
      title={event.calendar_name ?? undefined}
      style={{ borderColor: color, color }}
      className="block break-words rounded-sm border border-dashed px-1.5 py-0.5 text-[11px] font-medium leading-tight hover:opacity-80"
    >
      {event.title}
    </a>
  );
}

/**
 * A timed Google Calendar event positioned on the day grid. Rendered UNDER
 * task blocks (tasks stay grabbable) with a hollow outline treatment so
 * meetings read as context, not to-dos. Positioned from the RFC3339 string's
 * own clock (the fetch layer returns times in the user's preferred zone) —
 * the same basis that chose this event's day column. Events poking past the
 * grid's visible hours are clamped, not dropped, so a 5–7 AM meeting still
 * shows its 6–7 portion.
 */
function EventBlock({ event }: { event: CalendarEvent }) {
  const clockStart = eventClockMinutes(event.start);
  if (clockStart === null) return null;
  const durationMin =
    event.start && event.end
      ? Math.max(
          15,
          Math.round(
            (new Date(event.end).getTime() - new Date(event.start).getTime()) /
              60_000
          )
        )
      : 60;

  const gridMin = (HOUR_END - HOUR_START) * 60;
  const startMin = clockStart - HOUR_START * 60;
  const visibleStart = Math.max(startMin, 0);
  const visibleEnd = Math.min(startMin + durationMin, gridMin);
  if (visibleEnd <= visibleStart) return null; // entirely outside grid hours

  const top = visibleStart / MIN_PER_PX;
  const height = (visibleEnd - visibleStart) / MIN_PER_PX;

  const color = event.color ?? EVENT_FALLBACK_COLOR;
  const style: React.CSSProperties = {
    top,
    height: Math.max(height, 18),
    borderColor: color,
    backgroundColor: `${color}0d`,
  };

  return (
    <a
      href={event.html_link ?? undefined}
      target="_blank"
      rel="noreferrer"
      title={event.calendar_name ?? undefined}
      style={style}
      className="absolute left-1 right-1 overflow-hidden rounded-md border border-dashed px-2 py-1 text-left text-xs hover:opacity-80"
    >
      <div className="break-words font-medium leading-tight text-neutral-700 dark:text-neutral-200">
        {event.title}
      </div>
      {height > 30 && (
        <div className="mt-0.5 text-[10px] text-neutral-500">
          {formatEventTime(event)}
        </div>
      )}
    </a>
  );
}

function AllDayChip({ task, color }: { task: Task; color: string }) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    isDragging,
  } = useDraggable({ id: task.id });
  const isDone = task.status === "done";
  const style: React.CSSProperties = {
    backgroundColor: `${color}1a`,
    borderLeftColor: color,
    opacity: isDragging ? 0.4 : isDone ? 0.5 : 1,
    transform: transform
      ? `translate3d(${transform.x}px, ${transform.y}px, 0)`
      : undefined,
  };
  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      className={`cursor-grab break-words rounded-sm border-l-2 px-1.5 py-0.5 text-[11px] font-medium leading-tight text-neutral-800 active:cursor-grabbing dark:text-neutral-100 ${
        isDone ? "line-through" : ""
      } ${isDragging ? NO_LINK_NAV_WHILE_DRAGGING : ""}`}
    >
      <LinkifiedText text={task.title} />
    </div>
  );
}

function TaskBlock({ task, color }: { task: Task; color: string }) {
  const [expanded, setExpanded] = useState(false);
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    isDragging,
  } = useDraggable({ id: task.id });

  if (!task.deadline_time || !task.duration_minutes) return null;

  const [hh, mm] = task.deadline_time.split(":").map(Number);
  const startMin = (hh - HOUR_START) * 60 + mm;
  const top = startMin / MIN_PER_PX;
  const height = task.duration_minutes / MIN_PER_PX;

  if (top < 0 || top > (HOUR_END - HOUR_START) * HOUR_HEIGHT) return null;

  const isDone = task.status === "done";
  const opacity = isDone ? 0.5 : 1;

  const style: React.CSSProperties = {
    top,
    height: Math.max(height, 18),
    backgroundColor: `${color}1a`,
    borderLeftColor: color,
    opacity: isDragging ? 0.4 : opacity,
    transform: transform
      ? `translate3d(${transform.x}px, ${transform.y}px, 0)`
      : undefined,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      onClick={() => setExpanded(!expanded)}
      className={`absolute left-1 right-1 cursor-grab overflow-hidden rounded-md border-l-2 px-2 py-1 text-left text-xs shadow-sm transition-all hover:z-10 hover:shadow-md active:cursor-grabbing ${
        isDragging ? NO_LINK_NAV_WHILE_DRAGGING : ""
      }`}
    >
      <div
        className={`break-words font-medium leading-tight ${
          isDone ? "line-through" : ""
        } text-neutral-900 dark:text-neutral-100`}
      >
        <LinkifiedText text={task.title} />
      </div>
      {height > 30 && (
        <div className="mt-0.5 text-[10px] text-neutral-500">
          {task.deadline_time} · {task.duration_minutes}m
        </div>
      )}
    </div>
  );
}
