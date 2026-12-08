"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  OVERDUE_COLOR,
  PRIORITY_CONFIG,
  STATUS_CONFIG,
  QUICK_SCHEDULE,
  TASK_COMPLETE_ANTICIPATE_MS,
  TASK_COMPLETE_ANTICIPATE_SCALE,
  TASK_COMPLETE_CHECK_MS,
  TASK_COMPLETE_COLLAPSE_MS,
  TASK_COMPLETE_HALO_MS,
  TASK_COMPLETE_SLIDE_PX,
  TASK_COMPLETE_SLIDE_SCALE,
  TASK_COMPLETE_STRIKE_DELAY_MS,
  TASK_COMPLETE_STRIKE_MS,
  TASK_COMPLETE_TITLE_DELAY_MS,
  TASK_DELETE_COLLAPSE_MS,
  TASK_DELETE_DIM_OPACITY,
  TASK_DELETE_HOLD_MS,
  TASK_DELETE_SLIDE_PX,
  TASK_DELETE_SLIDE_SCALE,
  shouldSpark,
  formatCompletedDate,
  formatDuration,
  formatScheduleHint,
  formatTimeOfDay,
  locationReminderLabel,
  locationRowLabel,
  resolveQuickSchedule,
  rowEstimate,
  rowGutter,
  rowSchedule,
  rowSubline,
  nextOccurrenceNotice,
} from "@do-done/shared";
import type {
  Task,
  Project,
  TaskPriority,
  UpdateTaskInput,
} from "@do-done/shared";
import { formatRrule } from "@do-done/task-engine";
import { getClientTasksApi } from "@/lib/supabase/tasks-client";
import { useRowExit } from "@/lib/use-row-exit";
import { useTaskDeleting } from "@/lib/task-delete-events";
import { useRowMotion } from "@/lib/row-motion-context";
import { MOVE_PENDING_OPACITY, MOVING_FIELDS } from "@/lib/row-motion";
import {
  useIsCompact,
  useIsQuietRow,
  useKeepsCompleted,
  useProjectOpenCount,
  useSectionDay,
  useSectionOpenCount,
} from "@/lib/task-row-behavior";
import { useOpenTask } from "@/lib/open-task";
import { useHoldWhileEditing } from "@/lib/task-editing-hold";
import { taskPath } from "@/lib/task-link";
import { tagPath } from "@/lib/tag-link";
import { useTaskLocationLinks } from "@/lib/task-locations-context";
import { useCompletionStreak } from "@/lib/completion-streak";
import { CompletionSpark } from "./completion-spark";
import { LinkifiedText } from "./linkified-text";
import { ProjectIcon } from "./project-icon";
import { QuickScheduleIcon } from "./phosphor-icon";
import { ScheduleButton } from "./schedule-button";
import {
  TaskEditModalV2,
  PickerPopover,
  useClickOutside,
  estimateBarIndex,
  ScheduledTimeField,
  PRIORITY_OPTIONS,
  ESTIMATE_OPTIONS,
} from "./task-edit-modal-v2";
import { ProjectPickerPopover } from "./project-picker";
import { TaskContextMenu } from "./task-context-menu";
import { claimArrival, markArrival, playArrival } from "@/lib/happy-motion";
import { BulkActionMenu } from "./bulk-action-menu";
import { useUndoToast } from "./undo-toast";
import {
  useTaskSelection,
  orderedTaskIdsFromDom,
} from "@/lib/task-selection";

export interface TaskItemProps {
  task: Task;
  projects?: Project[];
  /** Suppress the per-row status pill. Set when the surrounding list is
   *  grouped by status: the group header already states the status for every
   *  row, so the badge is pure redundancy there. Defaults to false (shown). */
  hideStatusBadge?: boolean;
  /** The parent task, when the row is a subtask and the caller already has it
   *  in hand (e.g. a list that also holds the parent). Supplies the parent
   *  title for the "↳ parent" reference without a round-trip; when omitted the
   *  row resolves the title lazily from `task.parent_task_id`. */
  parentTask?: Pick<Task, "id" | "title"> | null;
  /** Suppress the "↳ parent" subtask reference. Set where the parent context is
   *  already obvious — e.g. a task's own detail page listing its subtasks right
   *  beneath it — so the breadcrumb isn't noisy redundancy. */
  hideParentRef?: boolean;
}

/* Everything in a wide row hangs off the title's FIRST line, not the middle of
   however many lines the title ends up taking. A long title wraps to two lines
   and centring floated the circle, the priority bars, the chips and the date
   into the gap between them — a row whose furniture sat lower than its
   neighbours' and lined up with nothing.

   The line is expressed as a 28px band (`h-7`) at the top of the row: the
   controls are boxes of exactly that height with their contents centred, and
   the chips — which are text-sized and can't take a height without stretching
   their own pill — are nudged into the same band with a top margin instead. 28
   rather than one line's 19.25 because that is already the row's natural
   content height (the priority button sets it), so the fix moves things
   sideways in the layout without changing a single row's height.

   The title itself carries the matching pad: its first line has to land in the
   centre of the band the rest of the row is centred in. */
function firstLineAlignment(isSubtask: boolean, compact: boolean) {
  // A subtask row stacks the "↳ parent" breadcrumb above its title, so the
  // block's first line belongs to the parent, not to this task — hanging the
  // circle and the chips off it would point them at the wrong thing. Those
  // rows keep the centred treatment, which reads correctly because the two
  // stacked lines are the row's subject together.
  if (isSubtask) {
    return {
      row: "@lg:items-center",
      band: "@lg:h-auto",
      cross: "@lg:items-center",
      title: "",
      meta: "",
    };
  }
  return {
    row: "",
    band: "@lg:h-7",
    cross: "@lg:items-start",
    // Half the slack the band leaves around one line of title, so the line
    // lands dead centre in it. Compact's title is smaller, so its slack is
    // larger.
    title: compact ? "@lg:pt-1.5" : "@lg:pt-1",
    meta: "@lg:mt-1",
  };
}

/**
 * A subtask breadcrumb marker: a corner arrow (↳) that both flags the row as a
 * subtask and points at its parent. Matches the app's hand-drawn icon style.
 */
function SubtaskArrowIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M4 5v6a4 4 0 004 4h12" />
      <path d="M15 11l5 4-5 4" />
    </svg>
  );
}

/**
 * The gutter's marks, keyed by what `rowGutter` decided: the shared ramp for
 * the colour, and a length that falls with the rank.
 *
 * Only the geometry is local. The colours come from `PRIORITY_CONFIG`, which
 * is what keeps this column in step with the picker that sets it — and the
 * reason they are applied as inline hex rather than `bg-red-500` is that
 * Tailwind v4's default palette is OKLCH and no longer lands on these values.
 */
const GUTTER_MARK = {
  overdue: { color: OVERDUE_COLOR, className: "h-[7px] w-[7px] rounded-full" },
  p1: { color: PRIORITY_CONFIG.p1.color, className: "h-4 w-[3px] rounded-[2px]" },
  p2: { color: PRIORITY_CONFIG.p2.color, className: "h-2.5 w-[3px] rounded-[2px]" },
  p3: { color: PRIORITY_CONFIG.p3.color, className: "h-1.5 w-[3px] rounded-[2px]" },
} as const;

/**
 * The urgency column: a red dot when the task is late, then a bar whose length
 * falls with the rank, and nothing at all for a P4.
 *
 * This replaces the four priority bars, which lit one segment for a P4 and so
 * put a mark on every row in the list. A mark that appears everywhere carries
 * no information, and P4 is what a task gets by never being triaged.
 * Priority is *ordinal*, so it belongs in position and length rather than in
 * hue; the ring beside it spends hue on the project, which is nominal. Same
 * encoding as the mobile row, decided by the same `rowGutter` in
 * @do-done/shared.
 *
 * The slot keeps its width whatever it draws, so the ring and the title never
 * shift between rows.
 */
function PriorityBars({ task }: { task: Task }) {
  const mark = rowGutter(task);
  return (
    <span className="inline-flex h-4 w-[7px] items-center justify-center">
      {mark ? (
        <span
          className={GUTTER_MARK[mark].className}
          style={{ backgroundColor: GUTTER_MARK[mark].color }}
        />
      ) : (
        /* Nothing at rest, but the row is where priority gets set, so a
           placeholder appears under the pointer — otherwise a P4 row has an
           invisible control and the affordance is lost. */
        <span className="h-2.5 w-[3px] rounded-[2px] bg-neutral-200 opacity-0 transition-opacity group-hover/row:opacity-100 dark:bg-neutral-700" />
      )}
    </span>
  );
}

const PRIORITY_ACCENT: Record<TaskPriority, string> = {
  p1: "bg-red-500",
  p2: "bg-amber-500",
  p3: "bg-indigo-500",
  p4: "bg-neutral-400",
};

/**
 * The priority bars on the row, but clickable: opens a small popover to set
 * priority inline without opening the full task modal. stopPropagation keeps
 * the row's own click (which opens the modal) from firing.
 */
function InlinePriorityEditor({
  task,
  priority,
  onChange,
}: {
  task: Task;
  priority: TaskPriority;
  onChange: (p: TaskPriority) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useClickOutside(ref, () => setOpen(false));
  return (
    <div
      ref={ref}
      className="relative flex shrink-0"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={`${rowGutter(task) === "overdue" ? "Overdue · " : ""}Priority: ${
          PRIORITY_CONFIG[priority].label
        } — click to change`}
        aria-label={`Priority ${PRIORITY_CONFIG[priority].label}`}
        className="rounded p-0.5 transition-colors hover:bg-neutral-100 dark:hover:bg-neutral-800"
      >
        <PriorityBars task={task} />
      </button>
      {open ? (
        <PickerPopover
          ariaLabel="Priority options"
          options={PRIORITY_OPTIONS.map((p) => ({
            key: p.value,
            code: p.code,
            label: p.label,
            selected: p.value === priority,
            onSelect: () => {
              onChange(p.value);
              setOpen(false);
            },
            accentClass: PRIORITY_ACCENT[p.value],
          }))}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}

/**
 * The "~1hr" estimate chip, but clickable: opens a popover to change the
 * estimate inline. Only rendered when the task already has a duration.
 */
function InlineEstimateEditor({
  durationMinutes,
  onChange,
  className = "",
}: {
  durationMinutes: number;
  onChange: (minutes: number) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useClickOutside(ref, () => setOpen(false));
  const activeIdx = estimateBarIndex(durationMinutes);
  return (
    <div
      ref={ref}
      className={`relative flex ${className}`}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="Time estimate — click to change"
        className="rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-medium text-neutral-600 transition-colors hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-700"
      >
        ~{formatDuration(durationMinutes)}
      </button>
      {open ? (
        <PickerPopover
          ariaLabel="Estimate options"
          options={ESTIMATE_OPTIONS.map((b, i) => ({
            key: String(b.minutes),
            code: b.code,
            label: b.label,
            selected: i === activeIdx,
            onSelect: () => {
              onChange(b.minutes);
              setOpen(false);
            },
            accentClass: "bg-indigo-500",
          }))}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}

/**
 * The project chip on the row, but clickable: opens the project picker to
 * switch, clear, or create-and-assign a project inline. Only rendered when
 * the task already has a project (adding one from scratch lives in the modal).
 */
function InlineProjectEditor({
  project,
  projects,
  selectedId,
  userId,
  onChange,
  onCreated,
  className = "",
}: {
  project: Project;
  projects: Project[];
  selectedId: string | null;
  userId: string;
  onChange: (projectId: string | null) => void;
  onCreated: (project: Project) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useClickOutside(ref, () => setOpen(false));
  return (
    <div
      ref={ref}
      className={`relative flex ${className}`}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={`Project: ${project.name} — click to change`}
        /* No colour dot: the ring at the head of the row is already this
           project's colour, and repeating it two inches away spends the row's
           second-most-prominent slot restating what its most prominent one
           just said. The chip keeps the name, and the click that edits it. */
        className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-xs text-neutral-500 transition-colors hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-800"
      >
        {project.name}
      </button>
      {open ? (
        <ProjectPickerPopover
          projects={projects}
          selectedId={selectedId}
          userId={userId}
          onSelect={onChange}
          onCreated={onCreated}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}

function formatTaskDate(dateStr: string): string {
  const date = new Date(dateStr + "T00:00:00");
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);

  if (date.getTime() === today.getTime()) return "Today";
  if (date.getTime() === tomorrow.getTime()) return "Tomorrow";

  const diff = Math.ceil(
    (date.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)
  );
  if (diff < 0) return "Overdue";
  // Inside the week the weekday is the useful part, but never on its own: a
  // list showing "Sat" gives no way to tell *which* Saturday, and a chip that
  // reads "Sat" today means something different tomorrow.
  if (diff <= 7) {
    return date.toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
  }
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function taskDateColor(dateStr: string): string {
  const date = new Date(dateStr + "T00:00:00");
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (date < today) return "text-red-500 bg-red-50 dark:bg-red-950";
  if (date.getTime() === today.getTime())
    return "text-orange-600 bg-orange-50 dark:bg-orange-950";
  return "text-neutral-500 bg-neutral-100 dark:bg-neutral-800";
}

/**
 * The same three states as {@link taskDateColor}, in text alone.
 *
 * The quiet row spends its colour on the ring and the gutter, so the date says
 * lateness in hue only, with no filled pill. Late stays red because the
 * gutter's dot already says so and the two must agree. Today keeps its amber;
 * every other day is plain.
 */
function taskDateTextColor(dateStr: string): string {
  const date = new Date(dateStr + "T00:00:00");
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (date < today) return "text-red-600 dark:text-red-400";
  // amber-700, not the orange-600 the chip uses. The chip sits on an orange-50
  // fill that lifts it; this text sits on the page, where orange-600 measures
  // 3.6:1. Same reason `colors.status.warning` in packages/ui is amber.
  if (date.getTime() === today.getTime())
    return "text-amber-700 dark:text-amber-400";
  return "text-neutral-500 dark:text-neutral-400";
}

export interface SchedulePatch {
  scheduled_date?: string | null;
  scheduled_time?: string | null;
}

/**
 * The scheduling chip on the row, but clickable: opens a popover to set the
 * do-date or time-of-day inline — mirroring the inline priority/estimate
 * editors. Renders nothing when the task has no schedule at all (the row's
 * "Find a time" affordance covers that case).
 */
function InlineScheduleEditor({
  scheduledDate,
  scheduledTime,
  deadlineDate,
  deadlineTime,
  onChange,
  quiet = false,
  headerDay = null,
}: {
  scheduledDate: string | null;
  scheduledTime: string | null;
  deadlineDate: string | null;
  deadlineTime: string | null;
  onChange: (patch: SchedulePatch) => void;
  /**
   * The day the section header above the row already names. A task scheduled
   * that day shows only its time, or, with no time, nothing until the row is
   * hovered: the control is still the way to reschedule, so it is hidden
   * rather than removed.
   */
  headerDay?: string | null;
  /**
   * Render as plain right-aligned text instead of a pill: the quiet row's date
   * column. Same button, same popover. Quiet is about what the row looks like
   * at rest, not about taking the editor away.
   */
  quiet?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useClickOutside(ref, () => setOpen(false));

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // The visible chip mirrors whichever schedule field is set, in priority
  // order: do-date > deadline.
  let label: string | null = null;
  let chipClass = "";
  let title = "";
  const dateColor = quiet ? taskDateTextColor : taskDateColor;
  const dayNamedAbove = !!scheduledDate && scheduledDate === headerDay;
  // With no time to show, the label is drawn but kept out of sight until the
  // row is hovered or the button is focused.
  const hiddenAtRest = dayNamedAbove && !scheduledTime;
  if (scheduledDate) {
    label =
      dayNamedAbove && scheduledTime
        ? formatTimeOfDay(scheduledTime)
        : formatTaskDate(scheduledDate) +
          (scheduledTime ? ` ${formatTimeOfDay(scheduledTime)}` : "");
    chipClass = dateColor(scheduledDate);
    title = scheduledTime ? `Scheduled for ${scheduledDate} at ${scheduledTime}` : `Scheduled for ${scheduledDate}`;
  } else if (deadlineDate) {
    label = formatTaskDate(deadlineDate) + (deadlineTime ? ` ${formatTimeOfDay(deadlineTime)}` : "");
    chipClass = dateColor(deadlineDate);
    title = deadlineTime ? `Deadline ${deadlineDate} at ${deadlineTime}` : `Deadline ${deadlineDate}`;
  }
  if (!label) return null;

  // Friendly quick-pick labels, each resolving to a concrete calendar date.
  const quick = QUICK_SCHEDULE.map((q) => ({
    label: q.label,
    icon: q.icon,
    date: resolveQuickSchedule(q.key),
  }));

  return (
    <div
      ref={ref}
      className="relative flex shrink-0"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={`${title} — click to reschedule`}
        className={`${
          quiet
            ? `shrink-0 rounded px-1 py-0.5 text-xs font-medium capitalize tabular-nums transition-colors hover:bg-neutral-100 dark:hover:bg-neutral-800 ${chipClass}`
            : `shrink-0 rounded-full px-2 py-0.5 text-xs font-medium capitalize transition-shadow hover:ring-1 hover:ring-inset hover:ring-neutral-300 dark:hover:ring-neutral-700 ${chipClass}`
        }${
          hiddenAtRest && !open
            ? " opacity-0 transition-opacity group-hover/row:opacity-100 focus-visible:opacity-100"
            : ""
        }`}
      >
        {label}
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label="Reschedule"
          className="dd-pop-in dd-pop-tr absolute right-0 top-full z-30 mt-2 w-60 rounded-lg border border-neutral-200 bg-white p-2.5 shadow-[0_12px_24px_rgba(17,24,39,0.10),0_2px_6px_rgba(17,24,39,0.05)] dark:border-neutral-800 dark:bg-neutral-950"
        >
          <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-neutral-400">
            Date
          </div>
          <div className="grid grid-cols-3 gap-1">
            {quick.map((q) => {
              const selected = scheduledDate === q.date;
              return (
                <button
                  key={q.label}
                  type="button"
                  onClick={() => onChange({ scheduled_date: q.date })}
                  className={`flex flex-col items-center gap-0.5 rounded-md px-2 py-1.5 text-center text-xs font-medium transition-colors ${
                    selected
                      ? "bg-indigo-500 text-white"
                      : "bg-neutral-50 text-neutral-700 hover:bg-neutral-100 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
                  }`}
                >
                  <QuickScheduleIcon icon={q.icon} size={14} />
                  <span>{q.label}</span>
                  <span
                    className={`text-[10px] font-normal ${
                      selected
                        ? "text-white/70"
                        : "text-neutral-400 dark:text-neutral-500"
                    }`}
                  >
                    {formatScheduleHint(q.date)}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span className="w-8 text-[10px] font-bold uppercase tracking-wider text-neutral-400">
              On
            </span>
            <input
              type="date"
              value={scheduledDate ?? ""}
              onChange={(e) => onChange({ scheduled_date: e.target.value || null })}
              className="flex-1 rounded-md border border-neutral-200 bg-white px-2 py-1 text-[13px] text-neutral-800 outline-none focus:border-indigo-400 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200"
            />
          </div>
          {/* Time-of-day reuses the modal's half-hour scroller (auto-centered
              on "now", with a "Specific time" escape hatch) so inline editing
              matches the full editor exactly. Only meaningful once a do-date is
              set, mirroring the modal's gating. */}
          {scheduledDate ? (
            <div className="mt-1.5 flex items-center gap-2">
              <span className="w-8 text-[10px] font-bold uppercase tracking-wider text-neutral-400">
                At
              </span>
              <ScheduledTimeField
                value={scheduledTime}
                onChange={(v) => onChange({ scheduled_time: v })}
              />
            </div>
          ) : null}
          {scheduledDate || scheduledTime ? (
            <button
              type="button"
              onClick={() => {
                onChange({ scheduled_date: null, scheduled_time: null });
                setOpen(false);
              }}
              aria-label="Clear schedule"
              className="mt-2 inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-red-600 transition-colors hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950"
            >
              × Clear
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Positions the right-click context menu at the cursor, then measures the
 * rendered menu and nudges it fully back on-screen: shifted left if it would
 * spill off the right edge, and shifted up if it would spill off the bottom —
 * the common case for rows near the bottom of a long list. Re-measures whenever
 * the menu resizes (the Deadline / Move-to sections expand in place) or the
 * window resizes, and caps the height so an unusually tall menu stays scrollable
 * inside a short viewport instead of overflowing it.
 */
function ContextMenuPositioner({
  anchor,
  children,
}: {
  anchor: { x: number; y: number };
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  // Null until measured; we render hidden for the first paint so the menu never
  // flashes at an unclamped position before the clamp runs.
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;

    const MARGIN = 8;
    const reposition = () => {
      const { width, height } = el.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      let left = anchor.x;
      if (left + width > vw - MARGIN) left = vw - MARGIN - width;
      left = Math.max(MARGIN, left);

      let top = anchor.y;
      if (top + height > vh - MARGIN) top = vh - MARGIN - height;
      top = Math.max(MARGIN, top);

      setPos({ top, left });
    };

    reposition();
    // Section expansion changes the menu's height without a window resize —
    // observe the element itself so it re-clamps as it grows.
    const ro = new ResizeObserver(reposition);
    ro.observe(el);
    window.addEventListener("resize", reposition);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", reposition);
    };
  }, [anchor.x, anchor.y]);

  return (
    <div
      ref={ref}
      className="absolute max-h-[calc(100vh-16px)] dd-scroll overflow-y-auto"
      style={{
        top: pos?.top ?? anchor.y,
        left: pos?.left ?? anchor.x,
        visibility: pos ? "visible" : "hidden",
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {children}
    </div>
  );
}


export function TaskItem({
  task,
  projects,
  hideStatusBadge,
  parentTask,
  hideParentRef,
}: TaskItemProps) {
  const router = useRouter();
  const [completed, setCompleted] = useState(task.status === "done");
  // Follow the status the row is handed. A tick here sets this flag at once,
  // but a task can also be completed somewhere else, such as the editor modal,
  // and the router refresh after that re-renders this row with the new status.
  // Without this the flag kept its first value, so on a surface that keeps
  // completed rows (the task's own page, "Show completed") the row still read
  // as open. It only runs when the status changes, so a refresh carrying the
  // old status cannot undo a tick that is still being written.
  useEffect(() => setCompleted(task.status === "done"), [task.status]);
  // The two edits that take the row out of a list — completing it and deleting
  // it — get an exit rather than a disappearance. Same shape, opposite
  // directions; see `useRowExit`.
  const exit = useRowExit();
  // Deletion is started from somewhere the row can't see: a context menu, the
  // editor modal, the bulk bar. The row's part is only to leave, which is why
  // `onGone` is empty — the deleter owns the refresh that actually drops it.
  useTaskDeleting(task.id, {
    onStart: () => exit.start(() => {}, "delete"),
    onCancel: () => exit.cancel(),
  });
  const keepsCompleted = useKeepsCompleted();
  // Animates the list when an edit moves this row, and owns the refresh that
  // follows the edit. See `row-motion.ts`.
  const motion = useRowMotion();
  // A task the user just created bounces in rather than appearing in one
  // frame. Only a create marks the id, so a page load or a scroll animates
  // nothing. See `lib/happy-motion.ts`.
  const shellRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (claimArrival(task.id)) playArrival(task.id, shellRef.current);
    // Mount only: a row asks once, as it arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // True from the moment an edit that may move the row is made until the
  // refreshed row arrives. A refresh hands every row a new `task` object, so a
  // new object is the signal that the server's answer is on screen.
  const [movePending, setMovePending] = useState(false);
  useEffect(() => setMovePending(false), [task]);
  // Compact density trims the row's own padding and leading. It changes nothing
  // about what the row renders — every chip and control is still here — so the
  // only branches below are on spacing and type scale.
  const compact = useIsCompact();
  // Quiet rows state their metadata as one muted line instead of as chips.
  // See `RowStyle` in @do-done/shared for what the trade is, and the Display
  // menu's "Row" control for where it is made.
  const quiet = useIsQuietRow();
  // What the surroundings know that the row cannot: whether ticking this off
  // empties its section or finishes its project. Both are null on surfaces with
  // no such notion, which simply means those rules can't fire there.
  const sectionOpen = useSectionOpenCount();
  const sectionDay = useSectionDay();
  const projectOpen = useProjectOpenCount();
  const streak = useCompletionStreak();
  // Parent title for the "↳ parent" subtask reference. Prefer the prop the
  // caller supplied; otherwise fall back to a lazily-resolved title so any list
  // view flags a subtask without every caller having to thread the parent
  // through. Derived (not synced via an effect) so the prop stays authoritative.
  const isSubtask = !!task.parent_task_id && !hideParentRef;
  const align = firstLineAlignment(isSubtask, compact);
  // Place reminders, read from the one account-wide query rather than fetched
  // per row. Empty wherever there is no provider (Storybook, tests), which is
  // the state this row was in before the chip existed.
  const locationLinks = useTaskLocationLinks(task.id);
  const placeLabel = locationRowLabel(locationLinks);
  const [fetchedParentTitle, setFetchedParentTitle] = useState<string | null>(
    null
  );
  const parentTitle = parentTask?.title ?? fetchedParentTitle;
  useEffect(() => {
    // Skip when there's nothing to resolve: not a subtask, ref suppressed, or
    // the caller already handed us the title.
    if (!isSubtask || parentTask?.title) return;
    const parentId = task.parent_task_id;
    if (!parentId) return;
    let cancelled = false;
    (async () => {
      const tasks = await getClientTasksApi();
      const { data } = await tasks.getById(parentId);
      if (!cancelled && data) setFetchedParentTitle(data.title);
    })();
    return () => {
      cancelled = true;
    };
  }, [isSubtask, task.parent_task_id, parentTask?.title]);
  // The editor lives in the app-wide provider so it can also be opened by URL
  // (`?task=<id>`) and so a task showing in two lists still opens once. The
  // local `editing` state is the fallback for rows rendered outside it —
  // Storybook and the component tests.
  const openTask = useOpenTask();
  const [localEditing, setLocalEditing] = useState(false);
  // True whichever owner has this row's editor up.
  const editing = openTask ? openTask.task?.id === task.id : localEditing;
  const openEditor = useCallback(() => {
    if (openTask) openTask.open(task);
    else setLocalEditing(true);
  }, [openTask, task]);
  // The editor auto-saves, and a save can re-qualify the task out of the list
  // it was opened from. The editor no longer rides on this row, so it survives
  // that either way — but the hold is still what stops the row vanishing or
  // hopping to another group behind the open modal.
  useHoldWhileEditing(task, editing);
  // Right-click context menu, anchored at the cursor. Null = closed.
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);
  // Bulk right-click menu, opened when this row is right-clicked while it's
  // part of a multi-selection. Separate state so the two menus never collide.
  const [bulkMenuPos, setBulkMenuPos] = useState<{ x: number; y: number } | null>(
    null
  );

  // Multi-select. `registerTask`/`unregisterTask` are stable, so the row only
  // (re)registers its Task when the task itself changes — not on every
  // selection change elsewhere in the list.
  const selection = useTaskSelection();
  const { registerTask, unregisterTask } = selection;
  const selected = selection.isSelected(task.id);
  useEffect(() => {
    registerTask(task);
    return () => unregisterTask(task.id);
  }, [registerTask, unregisterTask, task]);
  // Optimistic local state for the inline row editors — keeps the row snappy
  // before the server round-trip / router.refresh lands.
  const [priority, setPriority] = useState(task.priority);
  const [duration, setDuration] = useState(task.duration_minutes);
  // Like the schedule fields below, these inline-editable values must sync back
  // from props after a router.refresh — otherwise an edit made elsewhere (e.g.
  // the edit modal) leaves the row's optimistic state frozen at its old value.
  useEffect(() => setPriority(task.priority), [task.priority]);
  useEffect(() => setDuration(task.duration_minutes), [task.duration_minutes]);
  // Schedule fields are optimistic too (for the inline When editor) but also
  // sync back from props — the Upcoming view mutates scheduled_date on drag, and
  // router.refresh re-feeds the server value after any edit.
  const [scheduledDate, setScheduledDate] = useState(task.scheduled_date);
  const [scheduledTime, setScheduledTime] = useState(task.scheduled_time);
  useEffect(() => setScheduledDate(task.scheduled_date), [task.scheduled_date]);
  useEffect(() => setScheduledTime(task.scheduled_time), [task.scheduled_time]);
  const [, startTransition] = useTransition();
  const toast = useUndoToast();
  // "Find a time" suggests a calendar slot — only useful when the task has no
  // schedule at all. Once any date/deadline exists, the date chip itself is the
  // (clickable) reschedule affordance, so the clock would be redundant.
  const hasSchedule = !!scheduledDate || !!task.deadline_date;
  const canSchedule = !!duration && !hasSchedule;
  // Optimistic project state mirrors the priority/estimate inline editors.
  // `createdProjects` holds projects made via the inline picker so the chip can
  // render them before the router.refresh round-trip lands.
  const [projectId, setProjectId] = useState(task.project_id);
  useEffect(() => setProjectId(task.project_id), [task.project_id]);
  const [createdProjects, setCreatedProjects] = useState<Project[]>([]);
  const allProjects = useMemo(
    () => [...(projects ?? []), ...createdProjects],
    [projects, createdProjects]
  );
  const project = projectId
    ? allProjects.find((p) => p.id === projectId) ?? null
    : null;
  // STATUS_CONFIG[task.status] can be undefined for an unmigrated DB still
  // serving legacy 'todo' / 'archived' values — guard before reading .color.
  const statusCfg = STATUS_CONFIG[task.status];
  // The ring is the row's identity slot: the project's colour, and its emoji
  // when it has one. Hue is a nominal channel — it says which, not how much —
  // so it fits a project, a label with no ordering, natively. A task with no
  // project keeps a deliberate neutral rather than looking unset. Status moved
  // out of the circle and into the badge that already states it in words.
  const ringColor = project?.color ?? "#94a3b8";
  const overdue = rowGutter(task) === "overdue";
  // Show a status text chip for everything that isn't the boring default.
  // Kept for `next`, `later`, `in_progress`, `done`, `cancelled`. When the
  // list is grouped by status, the group header states the status for every
  // row, so the chip is redundant there too — hide it.
  const showStatusBadge =
    !hideStatusBadge &&
    !!statusCfg &&
    task.status !== "not_started" &&
    task.status !== "inbox";

  // ── The quiet row's subline ──────────────────────────
  //
  // Built from the optimistic values rather than from `task`, so an inline edit
  // shows in the line on the same frame it shows in the control that made it.
  // The row holds its own copies of priority, estimate, schedule and project
  // until the refresh lands.
  const rowTask = useMemo(
    () => ({
      ...task,
      priority,
      duration_minutes: duration,
      scheduled_date: scheduledDate,
      scheduled_time: scheduledTime,
      project_id: projectId,
    }),
    [task, priority, duration, scheduledDate, scheduledTime, projectId]
  );
  // With no scheduled date the date column falls back to showing the deadline,
  // so the line must not also say it. Handled by hiding the field rather than
  // by filtering the rendered string, which would be a guess about wording.
  const columnShowsDeadline = !scheduledDate && !!task.deadline_date;
  const sublineParts = useMemo(() => {
    if (!quiet) return [];
    const parts = rowSubline(
      columnShowsDeadline ? { ...rowTask, deadline_date: null } : rowTask,
      {
        projectName: project?.name ?? null,
        // The column beside the title carries the schedule; `rowSubline` drops
        // exactly what `rowSchedule` returns, so nothing is said twice and
        // nothing is lost.
        hideSchedule: true,
        // Same reason the chip honoured it: a status-grouped list has already
        // put this word in the header above every row it applies to.
        hideStatus: hideStatusBadge,
      }
    );
    // Three facts the shared subline leaves out because a phone row has nowhere
    // to put them: the estimate (mobile gives it its own column), the place,
    // and tags. A wide row has the space.
    const estimate = rowEstimate(rowTask);
    if (estimate) parts.push(estimate);
    if (placeLabel) parts.push(placeLabel);
    return parts;
  }, [
    quiet,
    rowTask,
    columnShowsDeadline,
    project?.name,
    placeLabel,
    hideStatusBadge,
  ]);

  async function handleToggleComplete(e: React.MouseEvent) {
    e.stopPropagation();
    const next = !completed;
    // Paint first: the check springs in and the title's strike-through starts
    // drawing on this frame, before anything touches the network.
    setCompleted(next);
    // The halo marks the moment, so it only rings on the way in — reopening a
    // task is a correction, not an achievement. The burst is the same, and
    // gated on top: most completions don't get one. The counts are read here
    // rather than at render time because by the time the write lands the row
    // has already told the list it is done.
    if (next) {
      exit.pulse();
      // Claimed unconditionally, and only on the way in: *any* completion
      // starts today, including one that would have sparked for some other
      // reason. Asking only when the other rules missed would let a second
      // completion moments later claim the same day again.
      //
      // Unconditional within the task universe, that is. Buying milk must not
      // hold a run of working days alive — and unlike the burst, which
      // `sparkReason` gates internally, claiming has a side effect, so the
      // list item has to be turned away before the call rather than after it.
      const streakDay = task.is_list_item ? false : streak.claimStreakDay();
      if (
        shouldSpark(task, {
          openInSection: sectionOpen,
          openInProject: projectOpen,
          streakDay,
        })
      ) {
        exit.spark();
      }
    }

    // In a list that keeps completed tasks there is nothing to leave — the row
    // stays put, with its completed styling. Everywhere else it holds for a
    // beat and then collapses, so the rows below slide up into the gap.
    //
    // The exit starts now rather than after the write, or a slow connection
    // would leave the row sitting there mid-gesture. It's a promise we can
    // retract: a failed write cancels it and the row comes back.
    const leaving = !keepsCompleted;
    let collapsed = false;
    let written = false;
    // The refresh replaces this row with the server's answer, so it has to wait
    // for both — before the write it re-reads the old status, and before the
    // collapse it yanks the row out from under its own animation.
    const refreshWhenSettled = () => {
      if (collapsed && written) startTransition(() => router.refresh());
    };
    if (leaving) {
      exit.start(() => {
        collapsed = true;
        refreshWhenSettled();
      });
    } else {
      collapsed = true;
    }

    const revert = () => {
      setCompleted(!next);
      exit.cancel();
    };

    let error: Error | null = null;
    // The row a repeating task's completion created, so the toast can say when
    // it comes back and the row can open up when the refresh brings it in.
    let repeat: Task | null | undefined;
    try {
      const tasks = await getClientTasksApi();
      if (next) {
        ({ error, next: repeat } = await tasks.complete(task.id));
      } else {
        ({ error } = await tasks.reopen(task.id));
      }
    } catch (err) {
      error = err as Error;
    }
    if (repeat) markArrival(repeat.id);

    if (error) {
      revert();
      console.error("Failed to update task:", error);
      return;
    }

    if (next) {
      // `task.status` here is the row as it stood when the checkbox was
      // clicked — the closure captured it before the write — so Undo puts the
      // task back at that status rather than at the generic Not started.
      const priorStatus = task.status;
      const repeatNotice = nextOccurrenceNotice(repeat);
      toast.show({
        message: repeatNotice
          ? `Completed “${task.title}”. ${repeatNotice}`
          : `Completed “${task.title}”`,
        undo: async () => {
          // The row comes back into the list, so the watcher fades it in and
          // opens a gap for it rather than letting the rows below jump. For a
          // repeating task, reopen also takes the next occurrence back, and
          // the watcher fades that row out.
          const end = motion.begin();
          const api = await getClientTasksApi();
          await api.reopen(task.id, priorStatus);
          setCompleted(false);
          exit.cancel();
          motion.refresh(end);
        },
      });
    }

    written = true;
    refreshWhenSettled();
  }

  /**
   * The one path every edit made on the row takes: the inline chips and the
   * right-click menu alike.
   *
   *   1. start the row watcher, so the layout the user is looking at is the
   *      one any movement starts from;
   *   2. paint the edit on the row at once, and dim the row if the edit may
   *      move it — this is the acknowledgement, and it lands before the
   *      network does;
   *   3. write;
   *   4. refresh, and let the watcher animate whatever the new render changed.
   *
   * A failed write puts the row back and says so.
   */
  async function applyPatch(patch: UpdateTaskInput): Promise<boolean> {
    const prev = { priority, duration, scheduledDate, scheduledTime, projectId };
    const end = motion.begin();
    if (patch.priority) setPriority(patch.priority);
    if ("duration_minutes" in patch) setDuration(patch.duration_minutes ?? null);
    if ("scheduled_date" in patch) setScheduledDate(patch.scheduled_date ?? null);
    if ("scheduled_time" in patch) setScheduledTime(patch.scheduled_time ?? null);
    if ("project_id" in patch) setProjectId(patch.project_id ?? null);
    if (MOVING_FIELDS.some((field) => field in patch)) setMovePending(true);

    let error: unknown = null;
    try {
      const tasks = await getClientTasksApi();
      ({ error } = await tasks.update(task.id, patch));
    } catch (err) {
      error = err;
    }

    if (error) {
      setPriority(prev.priority);
      setDuration(prev.duration);
      setScheduledDate(prev.scheduledDate);
      setScheduledTime(prev.scheduledTime);
      setProjectId(prev.projectId);
      setMovePending(false);
      end();
      console.error("Failed to update task:", error);
      toast.show({ message: `Couldn't update “${task.title}”` });
      return false;
    }

    motion.refresh(end);
    return true;
  }

  function handlePriorityChange(next: TaskPriority) {
    void applyPatch({ priority: next });
  }

  function handleDurationChange(next: number) {
    void applyPatch({ duration_minutes: next });
  }

  function handleProjectChange(next: string | null) {
    void applyPatch({ project_id: next });
  }

  function handleScheduleChange(patch: SchedulePatch) {
    void applyPatch(patch);
  }

  // Which exit is running, in the three numbers the shell needs. Read off
  // `exit.kind` rather than branched at each use, so the two timelines can't
  // half-mix — a leftward slide over a completion's 260ms would be neither.
  const collapseMs = exit.deleting
    ? TASK_DELETE_COLLAPSE_MS
    : TASK_COMPLETE_COLLAPSE_MS;
  const slidePx = exit.deleting ? TASK_DELETE_SLIDE_PX : TASK_COMPLETE_SLIDE_PX;
  const slideScale = exit.deleting
    ? TASK_DELETE_SLIDE_SCALE
    : TASK_COMPLETE_SLIDE_SCALE;

  return (
    <>
      {/* Collapse shell for the row's exit. `grid-template-rows: 1fr → 0fr`
          animates a height the row never had to measure, and because the row
          shrinks in place the ones below it slide up on their own — no list-level
          layout animation, nothing for dnd-kit to fight. Inert (`1fr`, no
          transition running) until a completion or a deletion actually starts. */}
      <div
        className="grid transition-[grid-template-rows,opacity] ease-out motion-reduce:transition-none"
        style={{
          gridTemplateRows: exit.collapsing ? "0fr" : "1fr",
          opacity: exit.collapsing ? 0 : 1,
          transitionDuration: `${collapseMs}ms`,
        }}
        aria-hidden={exit.collapsing || undefined}
        /* What the row watcher measures and matches by task id. */
        data-task-shell={task.id}
        ref={shellRef}
      >
      {/* Clipping is what turns the `0fr` track into a visibly shrinking row,
          but it must not be on while the row is idle: the inline priority,
          project and schedule popovers are absolutely positioned *inside* the
          row, and a standing `overflow: hidden` would cut them off. */}
      <div className={exit.collapsing ? "overflow-hidden" : undefined}>
      {/* `@container` makes the row stack on its OWN available width rather
          than the viewport, so it goes two-row in any narrow column (a phone,
          a split pane, a narrow sidebar) — not just on small screens. Below
          ~32rem (`@lg`) the title takes its own row.

          It also carries the exit's *travel*, and which way it travels is what
          tells the two exits apart. A completed task hasn't been removed — it's
          in the Completed view and undoable for the length of the toast — so it
          slides right and reads as filed. A deleted one is going, so it goes
          left, further, and dims where it stands first. Transform costs no
          layout, so the height collapse underneath is unaffected, and the easing
          turns ease-*in* because a row on its way out shouldn't decelerate.

          The dim rides here rather than on the shell above so it can run on its
          own clock — it eases in across the *hold*, while the shell's opacity
          stays reserved for the collapse — and so it can hold its value once
          the collapse starts. Letting it lapse there multiplied a row fading to
          zero by one fading back to full, and the row visibly brightened on its
          way out. Hence the two durations, one per property. */}
      <div
        className="@container transition-[transform,opacity] motion-reduce:transition-none"
        style={{
          transform: exit.collapsing
            ? `translateX(${slidePx}px) scale(${slideScale})`
            : undefined,
          opacity: exit.deleting
            ? TASK_DELETE_DIM_OPACITY
            : movePending
              ? MOVE_PENDING_OPACITY
              : 1,
          transitionDuration: `${collapseMs}ms, ${TASK_DELETE_HOLD_MS}ms`,
          transitionTimingFunction: "cubic-bezier(0.4, 0, 1, 1)",
        }}
      >
      <div
        data-task-row={task.id}
        /* `leading-4` in compact is what actually shortens the row. Trimming
           the padding alone doesn't: the chips, badges and priority bars are
           inline boxes that inherit the body's ~24px line height, so the
           tallest of them — not the padding — sets the row's floor. Capping
           leading here shrinks every one of them at once, and the few children
           that need their own leading (the title, the subtask breadcrumb)
           already declare it. */
        className={`group/row flex cursor-pointer items-start rounded-lg px-3 transition-colors ${align.row} ${
          compact ? "gap-2.5 py-1 leading-4" : "gap-3 py-2.5"
        } ${
          /* The condemned wash. It outranks selection and hover both — a row
             that is going has nothing useful left to say about being picked or
             pointed at, and this is the only moment red means "leaving" rather
             than "overdue". Held to a tint: the row still has to be readable,
             because reading it is what the hold is for. */
          exit.deleting
            ? "bg-red-50 dark:bg-red-950/40"
            : selected
              ? "bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/40 dark:hover:bg-indigo-950/60"
              : "hover:bg-neutral-50 dark:hover:bg-neutral-900"
        }`}
        onMouseDown={(e) => {
          // Stop Shift-click from painting a native text selection across rows.
          if (e.shiftKey) e.preventDefault();
        }}
        onClick={(e) => {
          // ⌘/Ctrl-click toggles one row; Shift-click extends a range; a plain
          // click while a selection is active toggles the row (selection mode).
          // Only a plain click with nothing selected opens the editor.
          if (e.metaKey || e.ctrlKey) {
            e.preventDefault();
            selection.toggle(task.id);
            return;
          }
          if (e.shiftKey) {
            e.preventDefault();
            selection.selectRange(task.id, orderedTaskIdsFromDom());
            return;
          }
          if (selection.isActive) {
            selection.toggle(task.id);
            return;
          }
          openEditor();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          // Store the raw cursor position; ContextMenuPositioner measures the
          // rendered menu and nudges it back on-screen near the edges (a fixed
          // clamp can't, since the menu's height varies with its content).
          const pos = { x: e.clientX, y: e.clientY };
          // Right-clicking inside a multi-selection acts on the whole set;
          // right-clicking a row that isn't part of it drops the selection and
          // shows the single-task menu, so the menu always matches the row.
          if (selection.isSelected(task.id) && selection.count > 1) {
            setBulkMenuPos(pos);
          } else {
            if (selection.isActive) selection.clear();
            setMenuPos(pos);
          }
        }}
      >
        {/* Wrapper keeps the completion circle centered on the title's first
            line — on its own 20px line box when the row stacks into two rows,
            in the wide row's 28px band otherwise. Selection has no per-row
            checkbox — ⌘/Ctrl-click, Shift-click and the keyboard shortcuts
            drive it, and the row highlight is the indicator. */}
        <div className={`flex h-5 shrink-0 items-center ${align.band}`}>
          <button
            onClick={handleToggleComplete}
            className="dd-check-btn flex h-5 shrink-0 items-center justify-center"
            aria-label={completed ? "Mark incomplete" : "Mark complete"}
          >
            {/* The check is always mounted and scaled to nothing when the task
                is open, so ticking it off animates a transform instead of a
                mount — a freshly mounted element has no "before" to move from.
                The overshoot easing gives it the little bounce that reads as a
                stamp rather than a fade.

                The ring itself flinches under the press before it fills:
                `active:` fires on pointer-down, ahead of React and the network,
                so the anticipation is genuinely the press rather than a replay
                of it. Without it the circle only ever reported a state change;
                with it the control answers the finger. */}
            <span
              className="dd-ring relative flex h-5 w-5 items-center justify-center rounded-full border-2"
              style={
                {
                  borderColor: ringColor,
                  // What `currentColor` resolves to inside the ring: the halo
                  // that rings out of it and the ghost check that previews a
                  // click both take the project's hue from here.
                  color: ringColor,
                  // Completion fills with the project's colour, the same way for
                  // every priority: done is a state, not a rank.
                  backgroundColor: completed ? ringColor : "transparent",
                  // The motion itself is `.dd-ring` in globals.css; these are
                  // the shared constants it reads.
                  "--dd-check-ms": `${TASK_COMPLETE_CHECK_MS}ms`,
                  "--dd-anticipate-ms": `${TASK_COMPLETE_ANTICIPATE_MS}ms`,
                  "--dd-anticipate-scale": `${TASK_COMPLETE_ANTICIPATE_SCALE}`,
                  "--dd-halo-ms": `${TASK_COMPLETE_HALO_MS}ms`,
                } as React.CSSProperties
              }
            >
              {/* Both are rendered only for the frames they run in — see
                  `exit.pulse` / `exit.spark`. The halo rings on every
                  completion; the burst only on one that earned it. */}
              {exit.pulsing ? (
                <span className="dd-check-halo" aria-hidden="true" />
              ) : null}
              {exit.sparking ? <CompletionSpark color={ringColor} /> : null}
              {/* The project's icon holds the ring until the task is done,
                  when the check takes the space — or until a pointer arrives,
                  when the ghost borrows it for as long as it hovers. A drawn
                  icon inherits `ringColor` here; an emoji brings its own. */}
              {project?.icon && !completed ? (
                <span
                  className="dd-check-icon flex items-center justify-center leading-none"
                  aria-hidden="true"
                  style={{ color: ringColor }}
                >
                  <ProjectIcon icon={project.icon} size={11} />
                </span>
              ) : null}
              {/* The hint that the ring is a button: the check this click would
                  draw, faint and a size small, springing up under the pointer.
                  Mounted only while there is something to hint at — on a done
                  row the real check is already there, and a ghost of it would
                  only muddy the state. Purely presentational, so it is hidden
                  from the accessibility tree; the button's own label is what
                  says what a click does. */}
              {!completed ? (
                <svg
                  className="dd-check-ghost absolute h-3 w-3"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={3}
                  aria-hidden="true"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M5 13l4 4L19 7"
                  />
                </svg>
              ) : null}
              <svg
                className="absolute h-3 w-3 text-white transition-transform motion-reduce:transition-none"
                style={{
                  transform: completed ? "scale(1)" : "scale(0)",
                  transitionDuration: `${TASK_COMPLETE_CHECK_MS}ms`,
                  transitionTimingFunction:
                    "cubic-bezier(0.34, 1.56, 0.64, 1)",
                }}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={3}
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M5 13l4 4L19 7"
                />
              </svg>
            </span>
          </button>
        </div>

        {/* Wrapper keeps the priority bars centered on the title's first line,
            the same way. */}
        <div className={`flex h-5 shrink-0 items-center ${align.band}`}>
          <InlinePriorityEditor
            task={task}
            priority={priority}
            onChange={handlePriorityChange}
          />
        </div>

        {/* Title gets its own row when the container is narrow so it's never
            crowded out by the metadata; from @lg up everything collapses back
            to a single inline row (the metadata wrapper becomes
            `display: contents`). */}
        <div
          className={`flex min-w-0 flex-1 flex-col @lg:flex-row ${align.cross} ${
            compact ? "gap-0.5 @lg:gap-1.5" : "gap-1 @lg:gap-2"
          }`}
        >
          {/* Title, with the subtask breadcrumb stacked above it so a subtask
              row reads "↳ parent / this task" in both the wide and stacked
              layouts. */}
          <div className={`flex min-w-0 flex-col gap-0.5 ${align.title}`}>
            {isSubtask ? (
              <Link
                href={taskPath(task.parent_task_id ?? "")}
                onClick={(e) => e.stopPropagation()}
                title={
                  parentTitle ? `Subtask of “${parentTitle}”` : "Subtask"
                }
                className="inline-flex w-fit max-w-full items-center gap-1 text-[11px] font-medium leading-none text-neutral-400 transition-colors hover:text-indigo-600 dark:text-neutral-500 dark:hover:text-indigo-400"
              >
                <SubtaskArrowIcon className="h-3 w-3 shrink-0" />
                <span className="truncate">{parentTitle ?? "Parent task"}</span>
              </Link>
            ) : null}
            {/* Compact clamps to a single line at every width — a row that can
                grow to two or three lines defeats the point of the mode, and a
                uniform row height is what makes a long list scannable. The full
                title is a hover away, and one click away in the editor. */}
            <span
              title={compact ? task.title : undefined}
              className={`break-words transition-colors ease-out motion-reduce:transition-none ${
                compact
                  ? "line-clamp-1 text-[13px] leading-tight"
                  : "line-clamp-2 text-sm leading-snug @lg:line-clamp-none"
              } ${
                completed
                  ? "text-neutral-400 dark:text-neutral-600"
                  : "text-neutral-900 dark:text-neutral-100"
              } ${
                /* Being late is said in weight as well as in the gutter, so it
                   reads from further away than a coloured chip ever did. */
                overdue && !completed ? "font-semibold" : ""
              }`}
              style={{
                transitionDuration: `${TASK_COMPLETE_CHECK_MS}ms`,
                // The colour trails the line rather than racing it, so the
                // words grey out in its wake.
                transitionDelay: completed
                  ? `${TASK_COMPLETE_TITLE_DELAY_MS}ms`
                  : "0ms",
              }}
            >
              {/* The strike-through is drawn, not switched on. It was the one
                  un-animated part of the gesture — a class flip on the tap's own
                  frame while everything around it eased — and it sits where the
                  eye already is, because it is where the words are.

                  An inline wrapper, so the rule follows the words: it fragments
                  one piece per line and each piece ends where its line's text
                  does. See `.dd-strike`. */}
              <span
                className={`dd-strike ${completed ? "dd-strike-on" : ""}`}
                style={
                  {
                    "--dd-strike-ms": `${TASK_COMPLETE_STRIKE_MS}ms`,
                    "--dd-strike-delay": `${TASK_COMPLETE_STRIKE_DELAY_MS}ms`,
                  } as React.CSSProperties
                }
              >
                <LinkifiedText text={task.title} />
              </span>
            </span>

            {/* The quiet row's one muted line. neutral-500 rather than the
                neutral-400 the chips used: this is now the only place a
                project, an estimate or a place is stated, and 400 on white
                measures about 2.5:1 — fine for decoration, not for
                information.

                Clamped to one line at every width. The line is a summary, and
                a task carrying six facts should not become the tallest row in
                the list to prove it. */}
            {quiet && (sublineParts.length > 0 || task.tags.length > 0) ? (
              <span className="line-clamp-1 text-xs leading-4 text-neutral-500 dark:text-neutral-400">
                {sublineParts.map((part, i) => (
                  <span key={`p${i}`}>
                    {i > 0 ? <span aria-hidden> · </span> : null}
                    {part}
                  </span>
                ))}
                {/* Tags stay links here. They are the one piece of row
                    metadata that navigates rather than describes, and plain
                    text would remove the only way into a tag from a list. */}
                {task.tags.map((tag, i) => (
                  <span key={tag}>
                    {sublineParts.length > 0 || i > 0 ? (
                      <span aria-hidden> · </span>
                    ) : null}
                    <Link
                      href={tagPath(tag)}
                      onClick={(e) => e.stopPropagation()}
                      title={`Show everything tagged #${tag}`}
                      className="transition-colors hover:text-indigo-600 dark:hover:text-indigo-400"
                    >
                      #{tag}
                    </Link>
                  </span>
                ))}
              </span>
            ) : null}
          </div>

          {/* The quiet row says all of that in the line above. What is left
              here is the date, in a column of its own. Everything the chips
              could edit is still reachable: the gutter is the priority editor,
              the date below is the schedule editor, and a click anywhere on
              the row opens the rest. */}
          {quiet ? (
            <div
              className={`${align.meta} flex shrink-0 items-center @lg:ml-auto`}
            >
              {completed ? (
                <span
                  className="shrink-0 px-1 text-xs font-medium tabular-nums text-neutral-500 dark:text-neutral-400"
                  title={
                    task.completed_at
                      ? `Completed ${new Date(task.completed_at).toLocaleString()}`
                      : "Completed"
                  }
                >
                  {rowSchedule({ ...rowTask, status: "done" })}
                </span>
              ) : (
                <InlineScheduleEditor
                  quiet
                  scheduledDate={scheduledDate}
                  scheduledTime={scheduledTime}
                  deadlineDate={task.deadline_date}
                  deadlineTime={task.deadline_time}
                  onChange={handleScheduleChange}
                  headerDay={sectionDay}
                />
              )}
            </div>
          ) : (
          <div
            className={`flex flex-wrap items-center @lg:contents ${
              compact ? "gap-1.5" : "gap-2"
            }`}
          >
            {/* The one chip in this row that navigates rather than edits.
                Every other chip opens a popover in place, so this is a Link
                and stops the click from also reaching the row (which would
                open the editor over the page it just navigated to).

                Deliberately *not* prefixed with a `#`, though the tags index
                and the tag page's heading both are. These chips share the
                row's width with the title, which is already down to two lines
                on a task carrying six of them; one more character per chip
                took enough that the title collapsed to a character per line.
                The pill says "tag" on its own here — the `#` is worth its
                width only where there is width to spare. */}
            {task.tags.map((tag) => (
              <Link
                key={tag}
                href={tagPath(tag)}
                onClick={(e) => e.stopPropagation()}
                title={`Show everything tagged #${tag}`}
                className={`${align.meta} rounded-full bg-indigo-50 px-2 py-0.5 text-xs text-indigo-600 transition-colors hover:bg-indigo-100 dark:bg-indigo-950 dark:text-indigo-400 dark:hover:bg-indigo-900`}
              >
                {tag}
              </Link>
            ))}

            {task.recurrence_rule && (
              <span
                className={`${align.meta} inline-flex items-center gap-1 rounded-full bg-violet-50 px-2 py-0.5 text-xs text-violet-600 dark:bg-violet-950 dark:text-violet-400`}
                title={task.recurrence_rule}
              >
                <svg
                  className="h-3 w-3"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                  />
                </svg>
                {formatRrule(task.recurrence_rule)}
              </span>
            )}

            {/* A place reminder, stated rather than edited.
                Most chips in this row open a popover; a place needs a search
                field, a direction, a radius and a map, which is a panel and
                not a popover — so this says what is set and the row's own
                click opens the editor that changes it. Without it a task set
                up on the phone ("buy milk when I get to Tesco") carries no
                date and reads on this row as one nobody has planned. */}
            {placeLabel && (
              <span
                className={`${align.meta} inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400`}
                title={locationReminderLabel(locationLinks)}
              >
                <svg
                  className="h-3 w-3"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                  aria-hidden
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"
                  />
                  <circle cx="12" cy="10" r="3" />
                </svg>
                {placeLabel}
              </span>
            )}

            {project && (
              <InlineProjectEditor
                className={align.meta}
                project={project}
                projects={allProjects}
                selectedId={projectId}
                userId={task.user_id}
                onChange={handleProjectChange}
                onCreated={(p) => setCreatedProjects((prev) => [...prev, p])}
              />
            )}

            {duration && (
              <InlineEstimateEditor
                className={align.meta}
                durationMinutes={duration}
                onChange={handleDurationChange}
              />
            )}

            {showStatusBadge && statusCfg && (
              <span
                /* Sentence case, like every other label on the row. Upper-casing
                   it was the one thing in the list shouting, and it made the
                   longest status ("In progress") half again as wide for no
                   added meaning.

                   Left free to wrap in the roomy layout, where a two-line badge
                   just makes an already-tall row slightly taller. Compact's
                   whole promise is a uniform row height, and a status breaking
                   across two lines is the one thing in the row that silently
                   breaks it — so there it stays on one line and the title
                   absorbs the squeeze instead. */
                className={`${align.meta} rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  compact ? "shrink-0 whitespace-nowrap" : ""
                }`}
                style={{
                  color: statusCfg.color,
                  backgroundColor: `${statusCfg.color}1a`,
                }}
                title={statusCfg.label}
              >
                {statusCfg.label}
              </span>
            )}

            {/* A completed task shows WHEN it was finished, not its (now
                irrelevant, usually "overdue") scheduled date — a neutral,
                non-editable chip. Falls back to "Today" between an optimistic
                completion and the refresh that stamps `completed_at`. */}
            {completed ? (
              <span
                className={`${align.meta} shrink-0 rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-500 @lg:ml-auto dark:bg-neutral-800 dark:text-neutral-400`}
                title={
                  task.completed_at
                    ? `Completed ${new Date(task.completed_at).toLocaleString()}`
                    : "Completed"
                }
              >
                {task.completed_at ? formatCompletedDate(task.completed_at) : "Today"}
              </span>
            ) : (
              /* Effective scheduling chip — clickable to reschedule inline
                 (do-date if set, else deadline). When a do-date and a distinct
                 deadline both exist, show the deadline as a static second chip.
                 `@lg:ml-auto` pushes the pair to the row's right edge on wide
                 containers, preserving the desktop layout. `shrink-0` is what
                 keeps that edge in the same place from row to row: the chips
                 inside refuse to shrink, so a shrinkable wrapper gets squeezed
                 narrower than its own contents on a long-title row and the
                 pill spills out past where `ml-auto` placed it — a date column
                 that wanders by a dozen-odd pixels.

                 Only this wrapper is pinned. The other chips have the same
                 shrinkable-box-around-unshrinkable-content shape, but they sit
                 inline after the title where nothing is claiming to be a
                 column, so their overflow is harmless — and pinning them is
                 not free: on a row that is genuinely over capacity something
                 has to absorb the squeeze, and taking chips out of the pool
                 just moves the damage onto whatever is still flexible (the
                 project chip collapsing to a single letter, the title breaking
                 one character per line). */
              (scheduledDate || task.deadline_date) && (
                <div className={`${align.meta} flex shrink-0 items-center gap-2 @lg:ml-auto`}>
                  <InlineScheduleEditor
                    scheduledDate={scheduledDate}
                    scheduledTime={scheduledTime}
                    deadlineDate={task.deadline_date}
                    deadlineTime={task.deadline_time}
                    onChange={handleScheduleChange}
                    headerDay={sectionDay}
                  />
                  {scheduledDate && task.deadline_date && scheduledDate !== task.deadline_date && (
                    <span
                      className="shrink-0 rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-medium text-red-600 dark:bg-red-950 dark:text-red-400"
                      title={`Hard deadline ${task.deadline_date}`}
                    >
                      by {formatTaskDate(task.deadline_date)}
                    </span>
                  )}
                </div>
              )
            )}
          </div>
          )}
        </div>

        {/* Always visible on touch (no hover); reveal on hover for pointer
            devices to keep the desktop list calm. Scoped to the row's own
            `group/row` so hovering one row never reveals a sibling's controls
            (an outer section may also be a `group`).

            The width is fixed at the two-action maximum (`w-12` = two 22px
            buttons and the 4px between them), and the strip is right-aligned
            inside it. Reveal is by opacity, so this strip occupies its width
            on every row whether or not the pointer is anywhere near it — and
            "Find a time" is conditional (`canSchedule`: an estimate, no
            schedule). So a one-action row reserved 26px less than a two-action
            one, and since the date chip is placed by `ml-auto` *against this
            strip*, the column it is trying to form stepped 26px left and back
            again down the list, on a difference nothing on screen explains.
            Padding out the shorter case is what makes the edge a column.

            Add a third action and this number has to grow with it: the buttons
            are `shrink-0`, so they will spill left over the date chip rather
            than quietly widening the strip. */}
        <div
          className={`flex shrink-0 items-center justify-end gap-1 opacity-100 transition-opacity ${align.band} ${
            /* Quiet drops the edit pencil, so the strip reserves one button's
               width instead of two. The pencil is the least earned control on
               the row: a click anywhere already opens the editor, and so does
               the context menu, so the strip spent 48px of every row on a third
               way to do it, visible only on devices that have hover.

               It cannot simply be removed in both modes. The date chip is
               placed by `ml-auto` against this strip, so a strip that varies in
               width moves the column the dates are trying to form. Reserving a
               fixed width is what keeps that edge still; quiet reserves less
               because it has less to hold. */
            quiet ? "w-6" : "w-12"
          } md:opacity-0 md:group-hover/row:opacity-100 md:focus-within:opacity-100`}
          onClick={(e) => e.stopPropagation()}
        >
          {canSchedule && duration && (
            <ScheduleButton taskId={task.id} durationMinutes={duration} />
          )}
          {!quiet && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                openEditor();
              }}
              className="rounded p-1 text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-600 dark:hover:bg-neutral-800 dark:hover:text-neutral-300"
              aria-label="Edit task"
            >
              <svg
                className="h-3.5 w-3.5"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"
                />
              </svg>
            </button>
          )}
        </div>
      </div>
      </div>
      </div>
      </div>

      {/* Only the fallback editor — inside the app the provider renders it once,
          above every list. */}
      {openTask ? null : (
        <TaskEditModalV2
          task={task}
          projects={allProjects}
          open={localEditing}
          onClose={() => setLocalEditing(false)}
        />
      )}

      {menuPos &&
        createPortal(
          <div
            className="fixed inset-0 z-50"
            onClick={() => setMenuPos(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenuPos(null);
            }}
          >
            <ContextMenuPositioner anchor={menuPos}>
              <TaskContextMenu
                task={task}
                projects={allProjects}
                onEdit={openEditor}
                onClose={() => setMenuPos(null)}
                onApply={applyPatch}
                onMutated={() => motion.refresh(motion.begin())}
              />
            </ContextMenuPositioner>
          </div>,
          document.body
        )}

      {bulkMenuPos &&
        createPortal(
          <div
            className="fixed inset-0 z-50"
            onClick={() => setBulkMenuPos(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setBulkMenuPos(null);
            }}
          >
            <ContextMenuPositioner anchor={bulkMenuPos}>
              <BulkActionMenu
                count={selection.count}
                projects={allProjects}
                onClose={() => setBulkMenuPos(null)}
              />
            </ContextMenuPositioner>
          </div>,
          document.body
        )}
    </>
  );
}
