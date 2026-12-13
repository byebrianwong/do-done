"use client";

/**
 * Task edit modal V2 — round-7 design.
 * See docs/task-input-design/round7-desktop.html for the visual reference.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  PRIORITY_CONFIG,
  STATUS_CONFIG,
  STATUS_ORDER,
  TASK_DESCRIPTION_MAX_LENGTH,
  classifyShortcutToken,
  datesBetweenLocalISO,
  extractTitleShortcuts,
  formatFullDate,
  formatRelativeDay,
  formatTimeOfDay,
  hashString,
  hexToRgb,
  shiftHue,
  type Project,
  type Task,
  type TaskPriority,
  type TaskStatus,
} from "@do-done/shared";
import {
  useAutoSaveTask,
  type AttachmentsApi,
  type TasksApi,
  type DayBusyness,
  type SaveStatus,
} from "@do-done/api-client";
import { getTasksApiFor } from "@/lib/supabase/tasks-client";
import { getAttachmentsApiFor } from "@/lib/supabase/attachments-client";
import { getLocationsApiFor } from "@/lib/supabase/locations-client";
import { isCopyLinkShortcut } from "@/lib/task-link";
import { useBackdropDismiss } from "@/lib/backdrop-dismiss";
import { useCopyTaskLink } from "@/lib/use-copy-task-link";
import { useDeleteTasks } from "@/lib/use-delete-tasks";
import { movesRow } from "@/lib/row-motion";
import { useRowMotion } from "@/lib/row-motion-context";
import { ProjectPickerPopover } from "./project-picker";
import { LinkifiedText } from "./linkified-text";
import { AttachmentsSection } from "./task-attachments";
import { LocationSection } from "./task-locations";
import { ProjectIcon } from "@/components/project-icon";
import { QuickScheduleIcon } from "@/components/phosphor-icon";
import { playPickPop, usePopOnChange } from "@/lib/happy-motion";
import { repeatButtonLabel, repeatChoices } from "@/lib/repeat-options";

// ─── Constants ─────────────────────────────────────────────

// Map minutes → bar index for display. Exported so the task row's inline
// estimate editor can reuse the same bucket boundaries.
export function estimateBarIndex(minutes: number | null): number {
  if (!minutes) return -1;
  if (minutes <= 30) return 0;
  if (minutes <= 60) return 1;
  if (minutes <= 120) return 2;
  if (minutes <= 240) return 3;
  if (minutes <= 480) return 4;
  return 5;
}

export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** `formatRelativeDay` returns lowercase prose; the headline wants a sentence. */
function capitalizeFirst(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function startOfWeek(d: Date): Date {
  // Sunday-start. Hour 0 local.
  const out = new Date(d);
  out.setHours(0, 0, 0, 0);
  out.setDate(out.getDate() - out.getDay());
  return out;
}

// ─── Sub-components ────────────────────────────────────────

/**
 * Copy and tone per save phase. `pending` and `saving` deliberately read the
 * same: the user doesn't care whether the request has left yet, only that the
 * edit is in hand and not on the server. Rendering them identically also means
 * the debounce elapsing doesn't cause a second, meaningless flicker.
 */
const SAVE_STATUS_COPY: Record<
  SaveStatus,
  { label: string; dot: string; text: string }
> = {
  idle: { label: "Auto-saves", dot: "bg-neutral-300", text: "text-neutral-500" },
  pending: { label: "Saving…", dot: "bg-amber-500", text: "text-amber-600" },
  saving: { label: "Saving…", dot: "bg-amber-500", text: "text-amber-600" },
  saved: { label: "Saved", dot: "bg-green-500", text: "text-green-600" },
  error: { label: "Save failed", dot: "bg-red-500", text: "text-red-600" },
};

/**
 * The standing, always-visible account of a failed save.
 *
 * The dot alone was never enough. It's 11px of colour with the reason parked in
 * a `title` tooltip — invisible on touch, invisible to a keyboard, and gone the
 * moment the pointer moves. A save that failed means something the user typed
 * is not on the server, which is worth a row of the modal and a way to act on
 * it, not a hover affordance.
 */
function SaveErrorBanner({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2 dark:border-amber-900/60 dark:bg-amber-950/40"
    >
      <span className="min-w-0 text-[12px] text-amber-800 dark:text-amber-200">
        {message}
      </span>
      <button
        type="button"
        onClick={onRetry}
        className="shrink-0 rounded-md border border-amber-300 px-2 py-0.5 text-[11px] font-semibold text-amber-800 transition-colors hover:bg-amber-100 dark:border-amber-800 dark:text-amber-200 dark:hover:bg-amber-900/50"
      >
        Retry
      </button>
    </div>
  );
}

function SaveStatusDot({
  status,
  error,
}: {
  status: SaveStatus;
  error: Error | null;
}) {
  const { label, dot, text } = SAVE_STATUS_COPY[status];
  // Pulse only while there's unsaved work — movement is what gets noticed at
  // the edge of vision, and it stops the moment the edit is safe.
  const inFlight = status === "pending" || status === "saving";
  return (
    <span
      className={`inline-flex items-center gap-1.5 text-[11px] font-medium transition-colors ${text}`}
      title={status === "error" && error ? error.message : "Changes auto-save"}
      aria-live="polite"
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${dot} ${inFlight ? "animate-pulse" : ""}`}
      />
      {label}
    </span>
  );
}

// ── Priority / Estimate metadata ───────────────────────

export const PRIORITY_OPTIONS: { value: TaskPriority; code: string; label: string }[] = [
  { value: "p1", code: "P1", label: "Urgent" },
  { value: "p2", code: "P2", label: "High" },
  { value: "p3", code: "P3", label: "Medium" },
  { value: "p4", code: "P4", label: "Low" },
];

export const ESTIMATE_OPTIONS: {
  minutes: number;
  code: string;
  label: string;
  short: string;
}[] = [
  { minutes: 30, code: "XS", label: "30 min or less", short: "≤30m" },
  { minutes: 60, code: "S", label: "~1 hr", short: "1h" },
  { minutes: 120, code: "M", label: "~2 hr", short: "2h" },
  { minutes: 240, code: "ML", label: "~4 hr", short: "4h" },
  { minutes: 480, code: "L", label: "~8 hr", short: "8h" },
  { minutes: 960, code: "XL", label: "16 hrs or more", short: "≥16h" },
];

/**
 * The dot colour each rank wears wherever it is listed. Not
 * `PRIORITY_CONFIG[p].color`: these are the same four Tailwind tones the task
 * row's gutter and the modal's stripe already use, so the swatch in the list
 * matches the mark the user clicked to open it.
 */
const PRIORITY_ACCENT: Record<TaskPriority, string> = {
  p1: "bg-red-500",
  p2: "bg-amber-500",
  p3: "bg-indigo-500",
  p4: "bg-neutral-400",
};

/**
 * Priority and estimate are both picked from `PickerPopover` — the same list
 * the task row, the quick-add chips and the context menu offer.
 *
 * They used to be little meters here: four (or six) 14px-wide bars you clicked
 * one of, with a hover preview and a click-the-current-value-to-clear rule.
 * Three things went wrong with that, and only one of them is fixable in
 * isolation. The 3px gaps between columns are dead space, so a click that
 * looks aimed lands on nothing; the hover preview means the meter under the
 * pointer is showing a value that is *not* the task's, so "click what you
 * see" sets what you were previewing; and re-picking the value the task
 * already had silently demoted it to Low. A 32px-tall row naming its value
 * has none of those failure modes, and it is the control the user has already
 * met everywhere else in the app.
 */
function priorityOptions(
  value: TaskPriority,
  onPick: (p: TaskPriority) => void
): PickerOption[] {
  return PRIORITY_OPTIONS.map((p) => ({
    key: p.value,
    code: p.code,
    label: p.label,
    selected: p.value === value,
    onSelect: () => onPick(p.value),
    accentClass: PRIORITY_ACCENT[p.value],
  }));
}

/** The estimate list, plus the row that clears one. Clearing needs to be an
 *  option you can see: it used to be "click the bucket that's already lit",
 *  which is indistinguishable from re-confirming it. */
function estimateOptions(
  value: number | null,
  onPick: (minutes: number | null) => void
): PickerOption[] {
  const activeIdx = estimateBarIndex(value);
  const options: PickerOption[] = ESTIMATE_OPTIONS.map((b, i) => ({
    key: String(b.minutes),
    code: b.code,
    label: b.label,
    selected: i === activeIdx,
    onSelect: () => onPick(b.minutes),
    accentClass: "bg-indigo-500",
  }));
  if (value != null) {
    options.push({
      key: "none",
      code: "—",
      label: "No estimate",
      selected: false,
      onSelect: () => onPick(null),
      accentClass: "bg-neutral-300 dark:bg-neutral-700",
    });
  }
  return options;
}

// ── Status ────────────────────────────────────────────────

/**
 * The status chip, on the title's own line.
 *
 * It had a whole band of the body to itself — a caps "STATUS" label, a
 * hairline above and below — which is a lot of furniture for one word, and it
 * sat several sections away from the completion circle that writes the same
 * column. Beside the title it's the same control, next to the other thing
 * that says what state this work is in, and the body loses a rule.
 *
 * The caps label went with the band: a dot the colour of the status, followed
 * by its name and a chevron, doesn't need to be told what it is. The name is
 * still spelled out for a screen reader on the button itself.
 */
function StatusField({
  value,
  onChange,
}: {
  value: TaskStatus;
  onChange: (s: TaskStatus) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useClickOutside(ref, () => setOpen(false));
  const cfg = STATUS_CONFIG[value];

  // Pops when the value changes. See `lib/happy-motion.ts`.
  const popRef = usePopOnChange<HTMLButtonElement>(value, playPickPop);
  return (
    <div ref={ref} className="relative">
      <button
        ref={popRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Status: ${cfg.label}`}
        title={`Status: ${cfg.label}`}
        className="inline-flex items-center gap-1.5 rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs font-semibold text-neutral-700 transition-colors hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-300 dark:hover:bg-neutral-900"
      >
        <span
          className="h-2 w-2 rounded-full"
          style={{ backgroundColor: cfg.color }}
        />
        {cfg.label}
        <span className="text-neutral-400">▾</span>
      </button>
      {open ? (
        <div
          role="listbox"
          aria-label="Status options"
          // Hung from the right edge: the chip sits at the right of the title
          // row, and a left-anchored panel would run past the modal's own
          // `overflow-hidden` and be cut in half.
          className="dd-pop-in dd-pop-tr absolute right-0 top-full z-30 mt-1 w-44 overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-lg dark:border-neutral-800 dark:bg-neutral-950"
        >
          {STATUS_ORDER.map((s) => {
            const c = STATUS_CONFIG[s];
            const selected = s === value;
            return (
              <button
                key={s}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onChange(s);
                  setOpen(false);
                }}
                className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors ${
                  selected
                    ? "bg-neutral-100 dark:bg-neutral-900"
                    : "hover:bg-neutral-50 dark:hover:bg-neutral-900"
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: c.color }}
                />
                <span className="text-neutral-800 dark:text-neutral-200">
                  {c.label}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

// ─── Project identity: the cover ───────────────────────────
//
// The editor's accents come from the task's project rather than a fixed
// indigo, so a task announces which part of your life it belongs to before
// you've read its title. Everything below is derived from columns that
// already exist — `projects.color` and `projects.icon` — so no new data.

/** Fallback identity for a task with no project: the app's own accent. */
const NO_PROJECT_COLOR = "#6366f1";

/** `"99 102 241"` — the space-separated form Tailwind's `rgb(… / <alpha>)`
 *  arbitrary values want, so every wash in the calendar derives from one var. */
function rgbTriple(hex: string): string {
  const rgb = hexToRgb(hex) ?? hexToRgb(NO_PROJECT_COLOR)!;
  return rgb.join(" ");
}

/** Blend toward black or white. Used for the two text tones — a project colour
 *  legible on white is rarely legible on near-black, and vice versa. */
function towardsTriple(hex: string, target: 0 | 255, amount: number): string {
  const rgb = hexToRgb(hex) ?? hexToRgb(NO_PROJECT_COLOR)!;
  return rgb
    .map((c) => Math.round(c + (target - c) * amount))
    .join(" ");
}

/**
 * The accent variables the scheduling surface reads. Set once on the modal
 * root; the calendar, the date headline and the time chip all resolve their
 * colour through these rather than a hard-coded indigo, which is what makes an
 * amber task look amber all the way down instead of only in its banner.
 */
export function accentVars(projectColor: string | null): React.CSSProperties {
  const base = projectColor ?? NO_PROJECT_COLOR;
  return {
    "--dd-accent": rgbTriple(base),
    "--dd-accent-ink": towardsTriple(base, 0, 0.26),
    "--dd-accent-ink-dark": towardsTriple(base, 255, 0.38),
  } as React.CSSProperties;
}

/**
 * Cover textures. Colour alone can't separate two projects that sit near each
 * other on the wheel — a violet "Mobile" and an indigo "Reading" read as the
 * same header at a glance. The pattern is what makes them distinct, so it is
 * chosen per project rather than being one house texture.
 */
const COVER_TEXTURES: { image: string; size: string }[] = [
  {
    image:
      "radial-gradient(circle, rgba(255,255,255,0.26) 1.6px, transparent 1.7px)",
    size: "15px 15px",
  },
  {
    image:
      "repeating-radial-gradient(circle at 12% 118%, transparent 0 17px, rgba(255,255,255,0.24) 17px 19px)",
    size: "auto",
  },
  {
    image:
      "repeating-linear-gradient(58deg, rgba(255,255,255,0.22) 0 2px, transparent 2px 13px)",
    size: "auto",
  },
  {
    image:
      "repeating-linear-gradient(0deg, rgba(255,255,255,0.2) 0 1.5px, transparent 1.5px 16px), repeating-linear-gradient(90deg, rgba(255,255,255,0.2) 0 1.5px, transparent 1.5px 16px)",
    size: "auto",
  },
  {
    image:
      "repeating-linear-gradient(135deg, rgba(255,255,255,0.2) 0 1.5px, transparent 1.5px 11px)",
    size: "auto",
  },
];

/**
 * Pick a texture from the project id. Deterministic and derived, so the same
 * project always wears the same pattern without storing one.
 */
export function coverTextureFor(projectId: string | null): {
  image: string;
  size: string;
} {
  if (!projectId) return COVER_TEXTURES[0];
  return COVER_TEXTURES[hashString(projectId) % COVER_TEXTURES.length];
}

/**
 * The banner. Carries the project (pill, emoji watermark, colour), the
 * estimate (a rail along its bottom edge) and — only when it's set above
 * Medium — the priority word. Priority's own signal is the stripe above this,
 * which is rendered by the modal so it can sit flush with the top edge.
 */
function TaskCover({
  project,
  projects,
  userId,
  onChangeProject,
  onProjectCreated,
  priority,
  onChangePriority,
  estimateMinutes,
  onChangeEstimate,
}: {
  project: Project | null;
  projects: Project[];
  userId: string;
  onChangeProject: (projectId: string | null) => void;
  onProjectCreated: (project: Project) => void;
  priority: TaskPriority;
  onChangePriority: (p: TaskPriority) => void;
  estimateMinutes: number | null;
  onChangeEstimate: (minutes: number | null) => void;
}) {
  const base = project?.color ?? NO_PROJECT_COLOR;
  const texture = coverTextureFor(project?.id ?? null);
  const gradient = `linear-gradient(118deg, ${base}, ${shiftHue(base, 14, 0.16)})`;

  return (
    // Two layers, and the split matters: **the artwork clips, the
    // controls don't**. The watermark bleeds off the corner and the texture
    // runs to the edges, both of which need `overflow-hidden` — but every
    // control down here (project, priority, estimate) opens a popover
    // *downwards*, out of a box 92px tall, and one `overflow-hidden` on the
    // shared parent clipped all three away to nothing. They opened, they were
    // focusable, they were simply invisible, which is exactly what "clicking
    // doesn't do anything" looks like from the outside.
    <div className="relative h-16 shrink-0 sm:h-[92px]">
      <div
        aria-hidden
        className="absolute inset-0 overflow-hidden"
        style={{
          backgroundImage: `${texture.image}, ${gradient}`,
          backgroundSize: `${texture.size}, auto`,
        }}
      >
        {/* Emoji watermark, bled off the top-right corner so it never competes
            with the controls that sit along the cover's bottom edge. */}
        {project?.icon ? (
          <span
            className="pointer-events-none absolute -right-3.5 -top-4 flex select-none leading-none text-white opacity-30 drop-shadow-[0_4px_10px_rgba(0,0,0,0.2)] sm:-top-[18px]"
            style={{ rotate: "-13deg" }}
          >
            {/* A drawn icon has no colours of its own, so on the cover it takes
                white — the same treatment the controls beside it get. */}
            <ProjectIcon icon={project.icon} size={86} />
          </span>
        ) : null}
        {/* Darkens the bottom so white controls hold their contrast over a pale
            project colour (amber and lime are the ones that would otherwise
            wash out). */}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/25 to-transparent to-[62%]" />
      </div>

      {/* A flex column ending at the bottom, rather than two absolutely
          positioned rows: the pill and the rail are both bottom-aligned, and
          stacking them means the rail's generous hit area can't creep up over
          the project button the way overlapping absolute boxes did. */}
      <div className="relative flex h-full flex-col justify-end">
        <div className="flex items-end gap-2 px-3 pb-1">
          <CoverProjectPill
            project={project}
            projects={projects}
            userId={userId}
            onChange={onChangeProject}
            onCreated={onProjectCreated}
          />
          <CoverPriorityWord priority={priority} onChange={onChangePriority} />
        </div>

        <EstimateRail value={estimateMinutes} onChange={onChangeEstimate} />
      </div>
    </div>
  );
}

/** The project control, and the cover's own caption. */
function CoverProjectPill({
  project,
  projects,
  userId,
  onChange,
  onCreated,
}: {
  project: Project | null;
  projects: Project[];
  userId: string;
  onChange: (projectId: string | null) => void;
  onCreated: (p: Project) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useClickOutside(ref, () => setOpen(false));

  // Pops when the value changes. See `lib/happy-motion.ts`.
  const popRef = usePopOnChange<HTMLButtonElement>(project?.id ?? null, playPickPop);
  return (
    <div ref={ref} className="relative min-w-0">
      <button
        ref={popRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={project ? `Project: ${project.name}` : "Set project"}
        className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-black/25 px-2.5 py-1 text-[12px] font-bold tracking-wide text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.24)] backdrop-blur-sm transition-colors hover:bg-black/40"
      >
        <span
          className={`h-2 w-2 shrink-0 rounded-full ${
            project ? "bg-white" : "border border-dashed border-white/80"
          }`}
        />
        <span className="truncate">{project ? project.name : "No project"}</span>
      </button>
      {open ? (
        <ProjectPickerPopover
          projects={projects}
          selectedId={project?.id ?? null}
          userId={userId}
          onSelect={onChange}
          onCreated={onCreated}
          onClose={() => setOpen(false)}
          align="left"
        />
      ) : null}
    </div>
  );
}

// ── Priority: a stripe, and a word by exception ───────────

// Coloured by exception, exactly like the cover's priority word: red and amber
// mean something, and everything at or below Medium is a hairline the same
// weight as the modal's other borders. Two reasons. Most tasks on a personal
// list never get a priority, so a permanently lit stripe would stop being
// read; and an indigo P3 stripe above a green project cover reads as a stray
// UI accent rather than as a property of the task. The value is still spoken
// by the button's aria-label at every level, and the meter behind it shows all
// four.
const PRIORITY_STRIPE_COLORS: Record<TaskPriority, string> = {
  p1: "bg-red-500",
  p2: "bg-amber-500",
  p3: "bg-neutral-200 dark:bg-neutral-800",
  p4: "bg-neutral-200 dark:bg-neutral-800",
};

/**
 * The stripe and the cover word open the same list, so the value can be
 * changed from whichever of the two the eye landed on.
 */
function PriorityPopover({
  value,
  onChange,
  align,
  onClose,
}: {
  value: TaskPriority;
  onChange: (p: TaskPriority) => void;
  align: "left" | "right";
  onClose: () => void;
}) {
  return (
    <PickerPopover
      ariaLabel="Priority options"
      align={align}
      options={priorityOptions(value, (p) => {
        onChange(p);
        onClose();
      })}
      onClose={onClose}
    />
  );
}

/**
 * The modal's top edge, coloured by priority. An edge is the one channel the
 * cover hasn't already spent — hue and texture belong to the project, so a
 * priority that reached for either would read as "something about the
 * project" instead.
 *
 * It is 7px tall, which is a fine *signal* and a poor *target*, so it is no
 * longer the only way in: the word on the cover below is a real button at
 * every rank now, and this is the shortcut for a pointer that happens to be up
 * here already.
 */
function PriorityStripe({
  value,
  onChange,
}: {
  value: TaskPriority;
  onChange: (p: TaskPriority) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useClickOutside(ref, () => setOpen(false));

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Priority: ${PRIORITY_CONFIG[value].label}`}
        title={`Priority: ${PRIORITY_CONFIG[value].label}`}
        className={`block h-[7px] w-full transition-colors ${PRIORITY_STRIPE_COLORS[value]}`}
      />
      {open ? (
        <PriorityPopover
          value={value}
          onChange={onChange}
          align="left"
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}

/**
 * The word on the cover — "Urgent priority", "Low priority", and the two in
 * between — in the rank's own colour.
 *
 * It used to appear only for Urgent and High, on the argument that furniture
 * which is empty on most tasks stops being read. True of a *label*; this is a
 * control. Hiding it below High meant a Medium or Low task had no visible
 * priority anywhere in the editor and no target to change one with except a
 * 7px stripe, so the rank read as absent rather than as low. The exception
 * rule still holds where there is no cost to being quiet — the stripe above stays
 * a hairline below High, and the task row's gutter still draws nothing at all
 * for P4.
 */
const PRIORITY_WORD_STYLES: Record<TaskPriority, string> = {
  p1: "bg-red-500 text-white shadow-[0_2px_8px_rgba(0,0,0,0.25)]",
  p2: "bg-amber-500 text-white shadow-[0_2px_8px_rgba(0,0,0,0.25)]",
  // Medium and Low sit on the project's own colour, which can be anything —
  // an indigo or a grey chip would vanish into half the palette. They wear the
  // pill the project name wears, and carry their colour as the dot instead.
  p3: "bg-black/25 text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.24)] backdrop-blur-sm",
  p4: "bg-black/25 text-white/90 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.2)] backdrop-blur-sm",
};

const PRIORITY_WORD_DOTS: Record<TaskPriority, string> = {
  p1: "bg-white",
  p2: "bg-white",
  p3: "bg-indigo-300",
  p4: "bg-neutral-300",
};

function CoverPriorityWord({
  priority,
  onChange,
}: {
  priority: TaskPriority;
  onChange: (p: TaskPriority) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useClickOutside(ref, () => setOpen(false));
  const loud = priority === "p1" || priority === "p2";

  // Pops when the value changes. See `lib/happy-motion.ts`.
  const popRef = usePopOnChange<HTMLButtonElement>(priority, playPickPop);
  return (
    <div ref={ref} className="relative ml-auto shrink-0">
      <button
        ref={popRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Priority: ${PRIORITY_CONFIG[priority].label}`}
        title={`Priority: ${PRIORITY_CONFIG[priority].label}`}
        className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-bold tracking-wide transition-colors hover:brightness-110 ${PRIORITY_WORD_STYLES[priority]}`}
      >
        {loud ? null : (
          <span
            aria-hidden
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${PRIORITY_WORD_DOTS[priority]}`}
          />
        )}
        {PRIORITY_CONFIG[priority].label} priority
      </button>
      {open ? (
        <PriorityPopover
          value={priority}
          onChange={onChange}
          align="right"
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}

// ── Estimate: a rail along the cover's bottom edge ────────

function formatEstimateShort(minutes: number): string {
  return minutes >= 60 ? `${Math.round(minutes / 60)}h` : `${minutes}m`;
}

/**
 * Six segments filling left to right. Length is the right metaphor for a
 * duration — a longer task is a longer bar — and the bottom edge is free
 * space the artwork wasn't using.
 */
function EstimateRail({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (minutes: number | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useClickOutside(ref, () => setOpen(false));

  const activeIdx = estimateBarIndex(value);

  // Pops when the value changes. See `lib/happy-motion.ts`.
  const popRef = usePopOnChange<HTMLButtonElement>(value, playPickPop);
  return (
    <div ref={ref} className="relative">
      <button
        ref={popRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={
          value
            ? `Estimate: ${formatEstimateShort(value)}`
            : "Set an estimate"
        }
        title={value ? `Estimate: ${formatEstimateShort(value)}` : "Set an estimate"}
        // The whole bottom strip of the cover is the hit area, not just the
        // 4px of visible rail.
        className="flex w-full items-center gap-2 px-3 pb-2 pt-1.5"
      >
        <span className="flex flex-1 items-center gap-[3px]">
          {ESTIMATE_OPTIONS.map((b, i) => (
            <span
              key={b.minutes}
              className={`h-1 flex-1 rounded-sm transition-colors ${
                i <= activeIdx ? "bg-white" : "bg-white/25"
              }`}
            />
          ))}
        </span>
        <span className="shrink-0 text-[11px] font-bold tabular-nums text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.4)]">
          {value ? formatEstimateShort(value) : "—"}
        </span>
      </button>
      {open ? (
        <PickerPopover
          ariaLabel="Estimate options"
          align="right"
          options={estimateOptions(value, (minutes) => {
            onChange(minutes);
            setOpen(false);
          })}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}
// ── Picker popover ─────────────────────────────────────

export interface PickerOption {
  key: string;
  code: string;
  label: string;
  selected: boolean;
  onSelect: () => void;
  accentClass: string;
  /** Optional muted secondary label, right-aligned (e.g. the resolved date
   *  "Sun Jul 5" next to a friendly shorthand like "Next week"). */
  hint?: string;
  /** A Phosphor name, drawn in place of the accent dot. The schedule options
   *  pass one; priority and estimate do not, because their dot carries the
   *  rank's own colour and an icon would throw that away. */
  icon?: string;
}

export function PickerPopover({
  options,
  onClose,
  ariaLabel,
  align = "left",
}: {
  options: PickerOption[];
  onClose: () => void;
  ariaLabel: string;
  /** Which edge the panel hangs from. A control near the modal's right edge
   *  needs "right", or the panel runs past it and the modal's own
   *  `overflow-hidden` clips it. */
  align?: "left" | "right";
}) {
  // Esc closes this list and nothing else. The editor's own Esc-to-close
  // handler is also on `window`, so stopping propagation in the bubble phase
  // never reached it, and Esc closed the whole editor. Listening in the
  // capture phase runs first and stops the event there, as the delete
  // confirmation does.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  // Date pickers carry a resolved-date hint per row; give them extra room so the
  // label and the hint sit on one line instead of wrapping.
  const hasHint = options.some((o) => o.hint);

  return (
    <div
      role="listbox"
      aria-label={ariaLabel}
      className={`dd-pop-in absolute top-full z-40 mt-2 overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-[0_12px_24px_rgba(17,24,39,0.10),0_2px_6px_rgba(17,24,39,0.05)] dark:border-neutral-800 dark:bg-neutral-950 ${
        align === "right" ? "dd-pop-tr right-0" : "left-0"
      } ${hasHint ? "min-w-[240px]" : "min-w-[180px]"}`}
    >
      {options.map((opt) => (
        <button
          key={opt.key}
          type="button"
          role="option"
          aria-selected={opt.selected}
          onClick={opt.onSelect}
          className={`flex w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-900 ${
            opt.selected ? "bg-indigo-50/60 dark:bg-indigo-950/40" : ""
          }`}
        >
          {opt.icon ? (
            <QuickScheduleIcon
              icon={opt.icon}
              className="shrink-0 text-neutral-500 dark:text-neutral-400"
            />
          ) : (
            <span
              className={`inline-flex h-2 w-2 shrink-0 rounded-full ${opt.accentClass}`}
              aria-hidden
            />
          )}
          {opt.code ? (
            <span className="w-[26px] text-[11px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
              {opt.code}
            </span>
          ) : null}
          <span className="text-[13px] font-medium text-neutral-800 dark:text-neutral-100">
            {opt.label}
          </span>
          {opt.hint ? (
            <span className="ml-auto text-[11px] font-medium text-neutral-400 dark:text-neutral-500">
              {opt.hint}
            </span>
          ) : null}
          {opt.selected ? (
            <span
              aria-hidden
              className={`${opt.hint ? "ml-1.5" : "ml-auto"} text-[11px] font-semibold text-indigo-600 dark:text-indigo-400`}
            >
              ✓
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

// Closes the popover when the user clicks anywhere outside `ref`.
export function useClickOutside(
  ref: React.RefObject<HTMLElement | null>,
  onOutside: () => void
) {
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const el = ref.current;
      if (!el) return;
      if (e.target instanceof Node && !el.contains(e.target)) {
        onOutside();
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [ref, onOutside]);
}

// Dismisses the editor. Deliberately quiet: everything auto-saves, so there is
// nothing to commit here, and this used to be a primary button wearing a green
// ✓ labelled "Done" — which read as "complete the task" rather than "close the
// editor". The ✓ now belongs to `CompleteToggle` alone.
//
// It carries no save-state caption either. That caption was a second claim
// about the user's data in a bigger font than the top-bar indicator, so it had
// to be kept honest in two places; with it gone, `SaveStatusDot` is the single
// place that speaks for save state.
function CloseButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="Close (all changes auto-saved)"
      className="inline-flex items-center gap-2 rounded-lg border border-neutral-200 px-3 py-1.5 text-[13px] font-semibold text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:border-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-900 dark:hover:text-neutral-100"
    >
      Close
      <span className="rounded bg-neutral-100 px-1.5 text-[10px] font-mono text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400">
        Esc
      </span>
    </button>
  );
}

// The completion circle from a task row, brought into the editor so completing
// the open task is one click here too — it was previously reachable only as one
// of seven entries in the Status dropdown. Same geometry and status colouring as
// `task-item.tsx`, so the control is the one the user already knows from the
// list. Writes through `setField`, so the Status field stays in sync.
function CompleteToggle({
  status,
  onChange,
}: {
  status: TaskStatus;
  onChange: (status: TaskStatus) => void;
}) {
  const completed = status === "done" || status === "cancelled";
  // STATUS_CONFIG[status] can be undefined for an unmigrated DB still serving
  // legacy values — guard before reading .color, as the row does.
  const statusColor = STATUS_CONFIG[status]?.color ?? "#94a3b8";
  const label = completed ? "Mark incomplete" : "Mark complete";
  return (
    <button
      type="button"
      onClick={() => onChange(completed ? "not_started" : "done")}
      aria-label={label}
      aria-pressed={completed}
      title={label}
      className="flex h-5 shrink-0 items-center justify-center"
    >
      <span
        className="flex h-5 w-5 items-center justify-center rounded-full border-2 transition-colors"
        style={{
          borderColor: completed ? "#d4d4d4" : statusColor,
          backgroundColor: completed ? "#d4d4d4" : "transparent",
        }}
      >
        {completed ? (
          <svg
            className="h-3 w-3 text-white"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={3}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M5 13l4 4L19 7"
            />
          </svg>
        ) : null}
      </span>
    </button>
  );
}

// Overflow menu in the top bar. Holds the actions that shouldn't sit in the
// chrome competing with the task's own controls — Delete was previously loose
// in the footer, a red button one slip away from the dismiss control.
// `open` is owned by the modal body so its Esc handler can close this first
// rather than dismissing the whole editor.
function TaskMenu({
  open,
  onOpenChange,
  onDelete,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDelete: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  useClickOutside(ref, close);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => onOpenChange(!open)}
        aria-label="Task menu"
        aria-haspopup="menu"
        aria-expanded={open}
        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-900"
      >
        <svg aria-hidden className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="currentColor">
          <circle cx="8" cy="3" r="1.5" />
          <circle cx="8" cy="8" r="1.5" />
          <circle cx="8" cy="13" r="1.5" />
        </svg>
      </button>
      {open ? (
        <div
          role="menu"
          aria-label="Task actions"
          className="dd-pop-in dd-pop-tr absolute right-0 top-full z-40 mt-1 w-44 overflow-hidden rounded-lg border border-neutral-200 bg-white py-1 shadow-lg dark:border-neutral-800 dark:bg-neutral-950"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onOpenChange(false);
              onDelete();
            }}
            className="flex w-full items-center px-3 py-1.5 text-left text-[13px] font-medium text-red-600 transition-colors hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950"
          >
            Delete task
          </button>
        </div>
      ) : null}
    </div>
  );
}

// ─── When calendar ──────────────────────────────────────────

function busyDotClass(item: { type: "task" | "event"; priority?: TaskPriority }): string {
  if (item.type === "event") {
    return "bg-transparent border-[1.5px] border-slate-400";
  }
  const color = {
    p1: "bg-red-500",
    p2: "bg-amber-500",
    p3: "bg-indigo-500",
    p4: "bg-neutral-400",
  }[item.priority ?? "p3"];
  return color;
}

function busyDotWidthClass(minutes: number): string {
  if (minutes <= 30) return "w-[5px]";
  if (minutes <= 60) return "w-[9px]";
  if (minutes <= 120) return "w-[14px]";
  if (minutes <= 240) return "w-[20px]";
  return "w-[28px]";
}

// ─── Today → task-date span ────────────────────────────────

/** One week row's window onto the span, in the grid's coordinate space. */
type WaveRun = {
  left: number;
  top: number;
  width: number;
  height: number;
  /** Distance from the span's start to this run's start, along the span. */
  offset: number;
};

type SpanWave = {
  runs: WaveRun[];
  /**
   * The scheduled day's own cell — the last window in the same coordinate
   * space, drawn over the cell rather than behind it. Null when the target
   * isn't on this grid, in which case the span simply runs off the edge.
   */
  target: WaveRun | null;
  /** Total length of the span across every row, end to end. */
  totalWidth: number;
  bandWidth: number;
  durationMs: number;
};

/**
 * Screen geometry for the wave that travels from "today" to the selected task
 * date, measured from the DOM inside `gridRef`. The cells are fluid-width
 * (`grid-cols-7` in a modal that resizes with the viewport), so their rendered
 * rects are the only reliable source — grid maths would drift.
 *
 * A span that wraps to the next week row is returned as several runs. Laid end
 * to end they form one continuous space the band crosses exactly once, so the
 * wave reads as a single sweep rather than restarting on each row.
 *
 * The span runs *through* the scheduled day, not up to it. That cell is
 * returned again on its own as `target` so the overlay can draw the crest over
 * the solid fill (see `.dd-wave-crest`); its offset is measured along the same
 * space, so the two layers are one band rather than two in step.
 */
function useSpanWave(
  gridRef: React.RefObject<HTMLDivElement | null>,
  fromDate: string,
  toDate: string | null,
  /** Dates strictly between the two — recomputed by the caller anyway. */
  between: string[]
): SpanWave | null {
  const [wave, setWave] = useState<SpanWave | null>(null);
  // Identity of the span, so the effect doesn't re-run on every array rebuild.
  const betweenKey = between.join(",");

  useEffect(() => {
    const el = gridRef.current;
    // Adjacent days (nothing in between) have no room for a wave, and the two
    // cell markers already sit side by side.
    if (!el || !toDate || toDate <= fromDate || betweenKey === "") {
      setWave(null);
      return;
    }
    const measure = () => {
      const base = el.getBoundingClientRect();
      const dates = [fromDate, ...betweenKey.split(","), toDate];
      const rects: DOMRect[] = [];
      for (const d of dates) {
        const cell = el.querySelector<HTMLElement>(`[data-date="${d}"]`);
        // A span running off the end of this grid still waves over the part
        // that is visible, so a missing cell just ends the run.
        if (!cell) break;
        rects.push(cell.getBoundingClientRect());
      }
      if (rects.length === 0) {
        setWave(null);
        return;
      }
      // Only a grid that got all the way to the scheduled day has a crest to
      // draw; one the span merely crosses ends at its edge, as before.
      const targetIdx = rects.length === dates.length ? rects.length - 1 : -1;

      // Group consecutive cells into per-row runs.
      const runs: WaveRun[] = [];
      let target: WaveRun | null = null;
      let offset = 0;
      let i = 0;
      while (i < rects.length) {
        const first = rects[i];
        let j = i;
        while (
          j + 1 < rects.length &&
          Math.abs(rects[j + 1].top - first.top) <= 2
        ) {
          j++;
        }
        const last = rects[j];
        const width = last.right - first.left;
        runs.push({
          left: first.left - base.left,
          top: first.top - base.top,
          width,
          height: first.height,
          offset,
        });
        // The target is always the final cell, so it closes whichever run it
        // lands in — its own window, offset by how far into that run it sits.
        if (targetIdx >= i && targetIdx <= j) {
          const cell = rects[targetIdx];
          target = {
            left: cell.left - base.left,
            top: cell.top - base.top,
            width: cell.width,
            height: cell.height,
            offset: offset + (cell.left - first.left),
          };
        }
        offset += width;
        i = j + 1;
      }

      const totalWidth = offset;
      if (totalWidth < 24) {
        setWave(null);
        return;
      }
      // A band roughly a day and a half wide reads as a soft swell rather than
      // a lit-up cell; clamped so very long spans don't wash the whole grid.
      const dayWidth = totalWidth / rects.length;
      const bandWidth = Math.min(Math.max(dayWidth * 1.6, 48), 190);
      // Constant travel speed, so a longer span takes proportionally longer
      // instead of the band accelerating across it.
      const durationMs = Math.min(
        Math.max((totalWidth + bandWidth) * 7.5, 2200),
        7000
      );
      setWave({ runs, target, totalWidth, bandWidth, durationMs });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [gridRef, fromDate, toDate, betweenKey]);

  return wave;
}

/**
 * The wave overlay. Rendered as the grid's first child so the day cells, which
 * come later in DOM order and are all positioned, paint on top of it — the band
 * glows through their translucent backgrounds instead of washing over the day
 * numbers.
 *
 * The crest is the exception, and `z-10` is what lifts it back over the one
 * cell that is opaque. Both layers are mounted in the same commit and given the
 * same duration, so they start together and stay one band.
 *
 * `cellRadius` has to match the cells the windows are cut from: the crest sits
 * *on* the selected day, so a corner rounder than the cell's would paint white
 * onto the grid behind it.
 */
function SpanWaveOverlay({
  wave,
  cellRadius = "rounded-lg",
}: {
  wave: SpanWave;
  cellRadius?: string;
}) {
  const { runs, target, totalWidth, bandWidth, durationMs } = wave;
  const bandVars = {
    "--dd-wave-width": `${bandWidth}px`,
    "--dd-wave-travel": `${totalWidth + bandWidth}px`,
    "--dd-wave-duration": `${durationMs}ms`,
  } as React.CSSProperties;
  /** One window onto the shared coordinate space, carrying one band layer. */
  const renderWindow = (run: WaveRun, band: string, z: string) => (
    <div
      key={`${z}-${run.top}-${run.left}`}
      className={`absolute overflow-hidden ${cellRadius} ${z}`}
      style={{
        left: run.left,
        top: run.top,
        width: run.width,
        height: run.height,
      }}
    >
      {/* Shifts this window into the span's shared coordinate space. */}
      <div
        className="absolute inset-y-0"
        style={{ left: -run.offset, width: totalWidth }}
      >
        <div className={band} style={bandVars} />
      </div>
    </div>
  );
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      {runs.map((run) => renderWindow(run, "dd-wave-band", ""))}
      {target ? renderWindow(target, "dd-wave-crest", "z-10") : null}
    </div>
  );
}

// ── Month grid for the "See more dates" scroll view ──

export function MonthGrid({
  year,
  month,
  todayStr,
  selectedDate,
  spanDates,
  spanList,
  busyByDate,
  onPick,
}: {
  year: number;
  month: number; // 0-indexed
  todayStr: string;
  selectedDate: string | null;
  /** Dates strictly between today and the selected date — the tinted runway. */
  spanDates: Set<string>;
  /** The same dates in order, for the wave to travel along. */
  spanList: string[];
  busyByDate: Map<string, DayBusyness>;
  onPick: (date: string) => void;
}) {
  const gridRef = useRef<HTMLDivElement | null>(null);
  const wave = useSpanWave(gridRef, todayStr, selectedDate, spanList);
  const first = new Date(year, month, 1);
  const firstDow = first.getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const cells: Array<{ date: string | null; day: number }> = [];
  for (let i = 0; i < firstDow; i++) cells.push({ date: null, day: 0 });
  for (let d = 1; d <= daysInMonth; d++) {
    const date = `${year}-${String(month + 1).padStart(2, "0")}-${String(
      d
    ).padStart(2, "0")}`;
    cells.push({ date, day: d });
  }
  // Pad trailing cells so each month ends on a complete week.
  while (cells.length % 7 !== 0) cells.push({ date: null, day: 0 });

  const monthLabel = first.toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });

  return (
    <div className="pt-1.5">
      <div className="sticky top-0 z-10 -mx-2 mb-1 bg-neutral-50/95 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-neutral-500 backdrop-blur dark:bg-neutral-900/95 dark:text-neutral-400">
        {monthLabel}
      </div>
      {/*
        The wave works here where the old arc couldn't: it sits behind these
        28px cells and glows through them, rather than crossing their centred
        digits like a strikethrough.
      */}
      <div ref={gridRef} className="relative grid grid-cols-7 gap-0.5">
        {wave ? <SpanWaveOverlay wave={wave} cellRadius="rounded-md" /> : null}
        {cells.map((c, i) => {
          if (!c.date) {
            return <div key={`pad-${i}`} className="h-7" />;
          }
          const date = c.date;
          const isPast = date < todayStr;
          const isToday = date === todayStr;
          const isActive = selectedDate === date;
          const inSpan = spanDates.has(date);
          const day = busyByDate.get(date);
          const hasBusy = (day?.items?.length ?? 0) > 0;
          return (
            <button
              type="button"
              key={date}
              data-date={date}
              disabled={isPast}
              onClick={() => {
                if (!isPast) onPick(date);
              }}
              className={`relative flex h-7 items-center justify-center rounded-md text-[12px] font-medium transition-colors ${
                isPast
                  ? "cursor-not-allowed text-neutral-300 dark:text-neutral-700"
                  : isActive
                    ? "bg-[rgb(var(--dd-accent))] text-white shadow-sm shadow-[0_2px_6px_rgb(var(--dd-accent)/0.4)]"
                    : isToday
                      ? "bg-[rgb(var(--dd-accent)/0.1)] ring-1 ring-inset ring-[rgb(var(--dd-accent)/0.75)] text-[rgb(var(--dd-accent-ink))] dark:bg-[rgb(var(--dd-accent)/0.2)] dark:text-[rgb(var(--dd-accent-ink-dark))]"
                      : inSpan
                        ? "bg-[rgb(var(--dd-accent)/0.13)] text-neutral-700 hover:bg-white hover:ring-1 hover:ring-neutral-200 dark:bg-[rgb(var(--dd-accent)/0.2)] dark:text-neutral-300 dark:hover:bg-neutral-800"
                        : "text-neutral-700 hover:bg-white hover:ring-1 hover:ring-neutral-200 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:ring-neutral-700"
              }`}
            >
              {c.day}
              {hasBusy && !isActive && !isPast ? (
                <span
                  className={`absolute bottom-0.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full ${
                    isToday
                      ? "bg-[rgb(var(--dd-accent))]"
                      : "bg-neutral-400 dark:bg-neutral-500"
                  }`}
                />
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// Progressive disclosure for the date picker.
type CalendarExpansion = "collapsed" | "two-weeks" | "months";

function ScheduleCalendar({
  scheduledDate,
  scheduledTime,
  deadlineDate,
  busyness,
  onPickDate,
  onChangeScheduledTime,
  onChangeDeadlineDate,
  recurrenceRule,
  onChangeRecurrenceRule,
}: {
  scheduledDate: string | null;
  scheduledTime: string | null;
  deadlineDate: string | null;
  busyness: DayBusyness[];
  onPickDate: (date: string) => void;
  onChangeScheduledTime: (v: string | null) => void;
  onChangeDeadlineDate: (v: string | null) => void;
  recurrenceRule: string | null;
  onChangeRecurrenceRule: (rule: string | null) => void;
}) {
  // Near the weekend (Thu–Sat), default to the two-week view so the next
  // week is visible at a glance; otherwise start collapsed to one week.
  const [expanded, setExpanded] = useState<CalendarExpansion>(() => {
    const day = new Date().getDay(); // 0=Sun … 4=Thu, 5=Fri, 6=Sat
    return day >= 4 && day <= 6 ? "two-weeks" : "collapsed";
  });
  // Number of months visible in the scroll view. Grows when the user
  // scrolls near the bottom.
  const [monthsAhead, setMonthsAhead] = useState(6);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const today = useMemo(() => {
    const t = new Date();
    t.setHours(0, 0, 0, 0);
    return t;
  }, []);
  const weekStart = useMemo(() => startOfWeek(today), [today]);
  const todayStr = ymd(today);

  // Special-date labels. Order = priority (active > today > tomorrow > …).
  // Each entry: { date: YYYY-MM-DD, label: short text }. The set is rendered
  // beneath the day number; only one label per cell.
  const specialLabels = useMemo(() => {
    const labels = new Map<string, string>();
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    labels.set(ymd(tomorrow), "tomorrow");

    // "This weekend" = upcoming Saturday in the current Sunday-start week.
    // Skip when today IS Saturday (covered by "today").
    if (today.getDay() !== 6) {
      const sat = new Date(weekStart);
      sat.setDate(sat.getDate() + 6);
      const key = ymd(sat);
      // Don't override "tomorrow" if today is Friday.
      if (!labels.has(key)) labels.set(key, "weekend");
    }

    const nextWk = new Date(today);
    nextWk.setDate(nextWk.getDate() + 7);
    labels.set(ymd(nextWk), "next wk");

    // "Next weekend" = the Saturday after this weekend.
    const nextWknd = new Date(weekStart);
    nextWknd.setDate(nextWknd.getDate() + 13);
    const nextWkndKey = ymd(nextWknd);
    if (!labels.has(nextWkndKey)) labels.set(nextWkndKey, "next wknd");

    // Always-set "today" last so it wins over any same-date entries above.
    labels.set(todayStr, "today");
    return labels;
  }, [today, weekStart, todayStr]);

  // Visible week rows depend on expansion. "months" still shows the current
  // week as an at-a-glance row above the scrollable months.
  const cells = useMemo(() => {
    const weeks = expanded === "two-weeks" ? 2 : 1;
    const out: { date: string; weekday: number; weekIdx: number }[] = [];
    for (let w = 0; w < weeks; w++) {
      for (let i = 0; i < 7; i++) {
        const d = new Date(weekStart);
        d.setDate(d.getDate() + w * 7 + i);
        out.push({ date: ymd(d), weekday: i, weekIdx: w });
      }
    }
    return out;
  }, [weekStart, expanded]);

  // Months for the scroll view — start at the current month so the user
  // sees context for the visible week.
  const months = useMemo(() => {
    const out: { year: number; month: number }[] = [];
    const startY = today.getFullYear();
    const startM = today.getMonth();
    for (let i = 0; i <= monthsAhead; i++) {
      const d = new Date(startY, startM + i, 1);
      out.push({ year: d.getFullYear(), month: d.getMonth() });
    }
    return out;
  }, [today, monthsAhead]);

  const busyByDate = useMemo(() => {
    const m = new Map<string, DayBusyness>();
    for (const d of busyness) m.set(d.date, d);
    return m;
  }, [busyness]);

  // The "runway": the days between now and when the task is scheduled. Only
  // forward spans have one — a task dated today or overdue has no distance to
  // show, and its own cell already carries the marker.
  const spanList = useMemo(() => {
    if (!scheduledDate || scheduledDate <= todayStr) return [];
    return datesBetweenLocalISO(todayStr, scheduledDate);
  }, [todayStr, scheduledDate]);
  const spanDates = useMemo(() => new Set(spanList), [spanList]);

  // The week strip's wave. It covers whatever part of the span is on this grid,
  // wrapping onto the second row as one continuous sweep. A target beyond the
  // visible weeks just means the wave runs to the edge, and the header above
  // still spells it out ("Thursday, January 22nd · in 1 week").
  const weekGridRef = useRef<HTMLDivElement | null>(null);
  const weekWave = useSpanWave(weekGridRef, todayStr, scheduledDate, spanList);

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 120) {
      setMonthsAhead((n) => n + 3);
    }
  }, []);

  return (
    <div>
      {/* Column headers */}
      <div className="grid grid-cols-7 gap-1 pb-1">
        {WEEKDAYS.map((w, i) => (
          <div
            key={w}
            className={`text-center text-[10px] font-bold uppercase tracking-wider ${
              i === 0 || i === 6
                ? "text-neutral-500"
                : "text-neutral-400"
            }`}
          >
            {w}
          </div>
        ))}
      </div>
      {/* Current-week cells */}
      <div ref={weekGridRef} className="relative grid grid-cols-7 gap-1">
        {weekWave ? <SpanWaveOverlay wave={weekWave} /> : null}
        {cells.map((c) => {
          const isWeekend = c.weekday === 0 || c.weekday === 6;
          const isPast = c.date < todayStr;
          const isToday = c.date === todayStr;
          const isActive = scheduledDate === c.date;
          const inSpan = spanDates.has(c.date);
          const numLabel = parseInt(c.date.split("-")[2], 10);
          const day = busyByDate.get(c.date);
          const dots = (day?.items ?? []).slice(0, 8);
          const specialLabel = isActive
            ? "selected"
            : specialLabels.get(c.date) ?? null;
          // Highlight tone for the label.
          const labelTone = isActive
            ? "text-white/75"
            : isToday
              ? "text-[rgb(var(--dd-accent-ink))] dark:text-[rgb(var(--dd-accent-ink-dark))]"
              : "text-neutral-400 dark:text-neutral-500";
          return (
            <button
              type="button"
              key={c.date}
              data-date={c.date}
              disabled={isPast}
              onClick={() => {
                if (!isPast) onPickDate(c.date);
              }}
              className={`relative flex aspect-square flex-col items-center justify-start overflow-hidden rounded-lg border-[1.5px] px-1 pt-2.5 pb-1.5 transition-all ${
                isPast
                  ? "opacity-30 cursor-not-allowed border-transparent bg-neutral-50 dark:bg-neutral-900"
                  : isActive
                    ? "border-[rgb(var(--dd-accent))] bg-[rgb(var(--dd-accent))] shadow-lg shadow-[0_10px_24px_rgb(var(--dd-accent)/0.4)] ring-2 ring-[rgb(var(--dd-accent)/0.2)]"
                    : isToday
                      ? // Today used to read as a plain white cell, quieter than
                        // every neighbour. It anchors the span now, so it gets
                        // its own outline — one step below the selected fill.
                        "border-[rgb(var(--dd-accent)/0.75)] bg-[rgb(var(--dd-accent)/0.10)] dark:bg-[rgb(var(--dd-accent)/0.2)]"
                      : inSpan
                        ? // Weekends already carry a 0.035 indigo wash, so the
                          // runway needs real separation from it to read as a
                          // span rather than as another weekend.
                          "border-transparent bg-[rgb(var(--dd-accent)/0.13)] hover:border-neutral-200 hover:bg-white dark:bg-[rgb(var(--dd-accent)/0.2)] dark:hover:bg-neutral-900"
                        : isWeekend
                          ? "border-transparent bg-[rgb(var(--dd-accent)/0.04)] hover:border-neutral-200 hover:bg-white dark:hover:bg-neutral-900"
                          : "border-transparent bg-neutral-50 hover:border-neutral-200 hover:bg-white dark:bg-neutral-900/50 dark:hover:bg-neutral-900"
              }`}
            >
              {isToday && !isActive && (
                <span className="absolute top-1 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-[rgb(var(--dd-accent))]" />
              )}
              <span
                className={`text-sm font-semibold leading-none ${
                  isActive
                    ? "text-white"
                    : "text-neutral-900 dark:text-neutral-100"
                }`}
              >
                {numLabel}
              </span>
              {specialLabel ? (
                <span
                  className={`mt-0.5 text-[9px] font-medium leading-none tracking-wider ${labelTone}`}
                >
                  {specialLabel}
                </span>
              ) : null}
              <div className="mt-auto flex w-full flex-wrap items-end justify-center gap-[2px] pb-0.5 min-h-[14px]">
                {dots.map((item) => (
                  <span
                    key={item.id}
                    title={`${item.title} · ${item.duration_minutes}m`}
                    className={`h-[5px] rounded-[2.5px] ${
                      isActive
                        ? "bg-white/70"
                        : busyDotClass(item)
                    } ${busyDotWidthClass(item.duration_minutes)}`}
                  />
                ))}
              </div>
            </button>
          );
        })}
      </div>

      {/* Action row: the three things you might want that the grid above
          can't say. Reaching further out in time (common), pinning a time of
          day (occasional), and setting a hard deadline (rare) — in that order,
          and sized in that order too.
          "Next week" used to sit in here as well, which made the row half
          quick-pick and half tooling. It was also the one entry that
          duplicated the grid: the same date is a cell in it, labelled "next
          wk", one click away either way. */}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {expanded !== "collapsed" ? (
          <button
            type="button"
            onClick={() =>
              setExpanded((e) =>
                e === "months" ? "two-weeks" : "collapsed"
              )
            }
            className="rounded-lg bg-neutral-50 px-3 py-2 text-xs font-medium text-neutral-600 transition-colors hover:bg-white hover:ring-1 hover:ring-neutral-200 dark:bg-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800"
          >
            See less ⇡
          </button>
        ) : null}
        {expanded !== "months" ? (
          <button
            type="button"
            onClick={() =>
              setExpanded((e) =>
                e === "collapsed" ? "two-weeks" : "months"
              )
            }
            className="flex-1 min-w-[140px] rounded-lg bg-[rgb(var(--dd-accent)/0.1)] px-2 py-2 text-xs font-medium text-[rgb(var(--dd-accent-ink))] transition-colors hover:bg-[rgb(var(--dd-accent)/0.18)] dark:bg-[rgb(var(--dd-accent)/0.22)] dark:text-[rgb(var(--dd-accent-ink-dark))]"
          >
            See more dates ⇣
          </button>
        ) : null}
        {/* A time of day is only meaningful once there's a day to hang it
            off, so this appears with the date rather than standing empty. */}
        {scheduledDate ? (
          <ScheduledTimeField
            value={scheduledTime}
            onChange={onChangeScheduledTime}
          />
        ) : null}
        <RepeatField
          value={recurrenceRule}
          onChange={onChangeRecurrenceRule}
        />
        <DeadlineDateField
          value={deadlineDate}
          scheduledDate={scheduledDate}
          onChange={onChangeDeadlineDate}
        />
      </div>

      {/* Expanded month scroll view */}
      {expanded === "months" ? (
        <div
          ref={scrollRef}
          onScroll={onScroll}
          className="mt-3 max-h-[280px] dd-scroll overflow-y-auto overscroll-contain rounded-lg border border-neutral-100 bg-neutral-50/60 px-2 pb-2 dark:border-neutral-900 dark:bg-neutral-900/40"
        >
          {months.map((m) => (
            <MonthGrid
              key={`${m.year}-${m.month}`}
              year={m.year}
              month={m.month}
              todayStr={todayStr}
              selectedDate={scheduledDate}
              spanDates={spanDates}
              spanList={spanList}
              busyByDate={busyByDate}
              onPick={onPickDate}
            />
          ))}
          <div className="mt-2 text-center text-[10px] text-neutral-400">
            scroll for more
          </div>
        </div>
      ) : null}
    </div>
  );
}

// ─── Subtasks section ───────────────────────────────────────

function SubtaskRow({
  task,
  onToggle,
  onOpen,
  onDelete,
}: {
  task: Task;
  onToggle: () => void;
  /** Open this subtask in the modal (drill down into its own editor). */
  onOpen: () => void;
  onDelete: () => void;
}) {
  const done = task.status === "done" || task.status === "cancelled";
  return (
    <div className="group flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-neutral-50 dark:hover:bg-neutral-900">
      <button
        type="button"
        onClick={onToggle}
        aria-label={done ? "Mark not done" : "Mark done"}
        aria-pressed={done}
        className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border-[1.5px] transition-colors ${
          done
            ? "border-indigo-500 bg-indigo-500 text-white"
            : "border-neutral-300 hover:border-indigo-500 dark:border-neutral-700"
        }`}
      >
        {done ? <span className="text-[10px] leading-none">✓</span> : null}
      </button>
      {/* The title opens the subtask in its own modal view. Clickable but not
          a <button>: it linkifies its URLs, and an <a> inside a <button> is
          invalid. Keyboard access to "open" is the chevron below, which is a
          real button — so this stays out of the tab order rather than nesting
          a link inside something focusable. It's still its own element (not
          the row) so it doesn't swallow clicks meant for the toggle/delete. */}
      <div
        onClick={onOpen}
        title={`Open “${task.title}”`}
        className={`min-w-0 flex-1 cursor-pointer truncate text-left text-[13px] transition-colors hover:text-indigo-600 dark:hover:text-indigo-400 ${
          done
            ? "text-neutral-400 line-through dark:text-neutral-600"
            : "text-neutral-800 dark:text-neutral-200"
        }`}
      >
        <LinkifiedText text={task.title} />
      </div>
      {/* Open affordance — a subtle chevron that appears on hover, echoing the
          "row is navigable" cue. It also carries this row's keyboard access to
          "open", so focus has to reveal it too, not just hover. */}
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open ${task.title}`}
        className="inline-flex h-5 w-5 items-center justify-center rounded-md text-neutral-300 opacity-0 transition-all hover:bg-neutral-100 hover:text-neutral-600 focus-visible:opacity-100 group-hover:opacity-100 dark:text-neutral-600 dark:hover:bg-neutral-800"
      >
        <svg
          className="h-3.5 w-3.5"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M9 5l7 7-7 7" />
        </svg>
      </button>
      <button
        type="button"
        onClick={onDelete}
        aria-label={`Delete ${task.title}`}
        className="inline-flex h-5 w-5 items-center justify-center rounded-md text-[14px] leading-none text-neutral-300 opacity-0 transition-all hover:bg-red-50 hover:text-red-500 group-hover:opacity-100 dark:text-neutral-600 dark:hover:bg-red-950"
      >
        ×
      </button>
    </div>
  );
}

function SubtasksSection({
  parentTask,
  tasksApi,
  onOpenSubtask,
}: {
  parentTask: Task;
  tasksApi: TasksApi;
  /** Drill the modal into a subtask's own editor. */
  onOpenSubtask: (task: Task) => void;
}) {
  const [subtasks, setSubtasks] = useState<Task[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await tasksApi.listSubtasks(parentTask.id);
      if (!cancelled) {
        setSubtasks(data);
        setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [parentTask.id, tasksApi]);

  useEffect(() => {
    if (adding) inputRef.current?.focus();
  }, [adding]);

  // DB trigger enforces depth ≤ 2, so depth 2 tasks can't have children.
  const canAdd = parentTask.depth < 2;

  const handleAdd = async () => {
    const title = draft.trim();
    if (!title) {
      setAdding(false);
      return;
    }
    const { data } = await tasksApi.create({
      title,
      parent_task_id: parentTask.id,
    });
    if (data) setSubtasks((prev) => [...prev, data]);
    setDraft("");
    // Keep the input open for rapid entry.
  };

  const handleToggle = async (st: Task) => {
    const next = st.status === "done" ? "not_started" : "done";
    const { data } = await tasksApi.update(st.id, { status: next });
    if (data) {
      setSubtasks((prev) => prev.map((s) => (s.id === data.id ? data : s)));
    }
  };

  const handleDelete = async (id: string) => {
    const { error } = await tasksApi.delete(id);
    if (!error) setSubtasks((prev) => prev.filter((s) => s.id !== id));
  };

  if (!canAdd && subtasks.length === 0 && loaded) return null;

  return (
    <div>
      <div className="mb-2 flex items-baseline gap-2.5">
        <span className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">
          Subtasks
        </span>
        {subtasks.length > 0 ? (
          <span className="text-[11px] font-medium text-neutral-500">
            {subtasks.filter((s) => s.status === "done").length}/{subtasks.length}
          </span>
        ) : null}
      </div>
      <div className="rounded-lg border border-neutral-100 bg-neutral-50/60 px-1.5 py-1.5 dark:border-neutral-900 dark:bg-neutral-900/40">
        {subtasks.map((st) => (
          <SubtaskRow
            key={st.id}
            task={st}
            onToggle={() => handleToggle(st)}
            onOpen={() => onOpenSubtask(st)}
            onDelete={() => handleDelete(st.id)}
          />
        ))}
        {canAdd ? (
          adding ? (
            <div className="flex items-center gap-2 px-2 py-1.5">
              <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border-[1.5px] border-dashed border-neutral-300 dark:border-neutral-700" />
              <input
                ref={inputRef}
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleAdd();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setDraft("");
                    setAdding(false);
                  }
                }}
                onBlur={() => {
                  if (draft.trim()) void handleAdd();
                  setAdding(false);
                }}
                placeholder="Subtask title…"
                className="flex-1 bg-transparent text-[13px] text-neutral-800 outline-none placeholder:text-neutral-400 dark:text-neutral-200"
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] font-medium text-neutral-500 transition-colors hover:bg-white hover:text-indigo-600 dark:hover:bg-neutral-900 dark:hover:text-indigo-400"
            >
              <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border-[1.5px] border-dashed border-neutral-300 text-[11px] leading-none dark:border-neutral-700">
                +
              </span>
              Add subtask
            </button>
          )
        ) : null}
      </div>
    </div>
  );
}

// ─── Notes field ────────────────────────────────────────────

/**
 * Notes, with URLs rendered as clickable links.
 *
 * A `<textarea>` can only ever hold dead text, so notes — the field a URL is
 * most likely to be pasted into — swap between a linkified read view and the
 * editor: click the notes to edit, blur to go back to links. Empty notes go
 * straight to the textarea so the "add notes" affordance still takes one click.
 */
// How close to the notes ceiling the character counter starts showing. 2,000
// chars of warning is a few paragraphs — enough to wrap up a thought rather
// than have the box stop taking input mid-word.
const NOTES_COUNTER_THRESHOLD = 2000;

function NotesField({
  value,
  onChange,
  error,
}: {
  value: string | null;
  onChange: (next: string | null) => void;
  /** Why the last save refused these notes, if it did. */
  error?: string;
}) {
  const [editing, setEditing] = useState(false);
  const text = value ?? "";
  const remaining = TASK_DESCRIPTION_MAX_LENGTH - text.length;

  // One box shared by both states — same padding, border and min-height — so
  // swapping between them doesn't nudge the layout. The min-height carries the
  // sizing rather than `rows`, which measures differently from a block element.
  // An unsaved-notes error tints the border so the eye lands on the field the
  // banner up top is talking about.
  const box = `w-full min-h-[5.25rem] rounded-lg border px-3.5 py-2.5 text-[13px] text-neutral-700 bg-neutral-50 dark:bg-neutral-900 dark:text-neutral-300 ${
    error
      ? "border-amber-300 dark:border-amber-800"
      : "border-neutral-100 dark:border-neutral-900"
  }`;

  // Shown in both the read and edit views: notes that didn't save are worth
  // saying so regardless of whether the box happens to be focused.
  const errorLine = error ? (
    <div className="mt-1 text-[11px] font-medium text-amber-700 dark:text-amber-400">
      {error}
    </div>
  ) : null;

  if (editing || text.length === 0) {
    return (
      <>
        <textarea
          value={text}
          autoFocus={editing}
          // The cap is why this is here: without it the browser happily accepts
          // notes the `tasks_description_check` constraint rejects, and the
          // rejected description then rides along in every later autosave patch
          // — so the task stops saving *at all*, not just its notes. `maxLength`
          // bounds pastes as well as keystrokes, so there's no way past it.
          maxLength={TASK_DESCRIPTION_MAX_LENGTH}
          onChange={(e) => onChange(e.target.value || null)}
          onBlur={() => setEditing(false)}
          placeholder="Tap to add notes…"
          className={`${box} block outline-none transition-colors focus:border-indigo-300 focus:bg-white dark:focus:border-indigo-700 dark:focus:bg-neutral-950`}
        />
        {/* Silent until the limit is actually in sight — a counter on an empty
            box is noise. It appears with room to spare so the ceiling is never
            a surprise mid-sentence. */}
        {remaining <= NOTES_COUNTER_THRESHOLD ? (
          <div
            aria-live="polite"
            className={`mt-1 text-right text-[11px] tabular-nums ${
              remaining <= 0
                ? "font-medium text-amber-600 dark:text-amber-500"
                : "text-neutral-400"
            }`}
          >
            {/* `<= 0`, not `=== 0`: `maxLength` bounds typing and pasting but
                doesn't truncate a value set from props, so a row stored before
                the limit tightened would otherwise count down past zero into
                negative numbers. */}
            {remaining <= 0
              ? "Notes are full"
              : `${remaining.toLocaleString()} characters left`}
          </div>
        ) : null}
        {errorLine}
      </>
    );
  }

  return (
    <>
      <div
        // Not a <button>: the read view contains anchors, and an <a> inside a
        // <button> is invalid. A click that lands on a link follows it (the
        // anchor stops propagation) — anywhere else opens the editor.
        role="textbox"
        tabIndex={0}
        aria-label="Notes"
        onClick={() => setEditing(true)}
        // Only a focus on the box itself (tabbing in) opens the editor. React's
        // onFocus is focusin, which bubbles — without this guard, clicking a
        // link focuses the anchor, unmounts the read view mid-click and the
        // navigation never happens.
        onFocus={(e) => {
          if (e.target === e.currentTarget) setEditing(true);
        }}
        className={`${box} cursor-text whitespace-pre-wrap break-words outline-none`}
      >
        <LinkifiedText text={text} />
      </div>
      {errorLine}
    </>
  );
}

// ─── Deadline field ─────────────────────────────────────────

function CheckeredFlagIcon({ className }: { className?: string }) {
  // Minimal checkered flag: pole on left, 4×3 checkerboard panel.
  // Squares alternate currentColor / transparent — the parent's text color
  // drives the dark squares.
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden
      className={className}
    >
      <path
        d="M3 2.25v11.5"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
      />
      {/* Row 1 */}
      <rect x="3.75" y="2.75" width="2" height="1.75" fill="currentColor" />
      <rect x="7.75" y="2.75" width="2" height="1.75" fill="currentColor" />
      <rect x="11.75" y="2.75" width="1.5" height="1.75" fill="currentColor" />
      {/* Row 2 (offset) */}
      <rect x="5.75" y="4.5" width="2" height="1.75" fill="currentColor" />
      <rect x="9.75" y="4.5" width="2" height="1.75" fill="currentColor" />
      {/* Row 3 */}
      <rect x="3.75" y="6.25" width="2" height="1.75" fill="currentColor" />
      <rect x="7.75" y="6.25" width="2" height="1.75" fill="currentColor" />
      <rect x="11.75" y="6.25" width="1.5" height="1.75" fill="currentColor" />
      {/* Flag outline */}
      <path
        d="M3.5 2.75h9.75v5.25H3.5z"
        stroke="currentColor"
        strokeWidth="0.85"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  );
}

function formatDeadlineShort(value: string): string {
  const d = new Date(value + "T00:00:00");
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// Quick-pick deadlines for the deadline popover. `scheduledDate` (the task's "do
// date") is threaded in so "Same as task date" can mirror it. Pure given a
// reference `today`, so the labels track the real calendar.
function deadlineQuickOptions(
  today: Date,
  scheduledDate: string | null
): { key: string; label: string; date: string }[] {
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  // "This weekend" = the upcoming Sunday (the day that closes the current
  // Sunday-start week); never today, so a Sunday rolls to the next one.
  const sunday = new Date(today);
  sunday.setDate(sunday.getDate() + ((7 - today.getDay()) % 7 || 7));
  const nextWeek = new Date(today);
  nextWeek.setDate(nextWeek.getDate() + 7);

  const opts: { key: string; label: string; date: string }[] = [];
  if (scheduledDate) opts.push({ key: "task", label: "Same as task date", date: scheduledDate });
  opts.push({ key: "tomorrow", label: "Tomorrow", date: ymd(tomorrow) });
  opts.push({ key: "weekend", label: "This weekend", date: ymd(sunday) });
  opts.push({ key: "nextweek", label: "Next week", date: ymd(nextWeek) });
  return opts;
}

function DeadlineDateField({
  value,
  scheduledDate,
  onChange,
}: {
  value: string | null;
  scheduledDate: string | null;
  onChange: (v: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useClickOutside(ref, () => setOpen(false));

  // Computed each render so "Tomorrow"/"This weekend"/"Next week" stay anchored
  // to the real today (cheap — four Date objects).
  const quickOptions = deadlineQuickOptions(new Date(), scheduledDate);

  const active = !!value;
  // Pops when the value changes. See `lib/happy-motion.ts`.
  const popRef = usePopOnChange<HTMLButtonElement>(value, playPickPop);
  return (
    <div ref={ref} className="relative">
      <button
        ref={popRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={value ? `Deadline ${formatDeadlineShort(value)}` : "Set deadline"}
        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
          active
            ? "bg-amber-50 text-amber-700 ring-1 ring-amber-200 hover:bg-amber-100 dark:bg-amber-950/60 dark:text-amber-300 dark:ring-amber-900"
            : "bg-neutral-50 text-neutral-500 hover:bg-white hover:ring-1 hover:ring-neutral-200 dark:bg-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800"
        }`}
      >
        <CheckeredFlagIcon className="h-3.5 w-3.5" />
        {/* Named even when unset. A bare flag was fine while this was one
            control among several in a row of quick picks; now that the row is
            three deliberate things, the rarest of them can't be the one that
            makes you hover to find out what it is. */}
        <span>{active ? `Deadline ${formatDeadlineShort(value!)}` : "Deadline"}</span>
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label="Deadline"
          className="dd-pop-in dd-pop-tr absolute right-0 top-full z-20 mt-2 w-60 rounded-lg border border-neutral-200 bg-white p-3 shadow-[0_12px_24px_rgba(17,24,39,0.10),0_2px_6px_rgba(17,24,39,0.05)] dark:border-neutral-800 dark:bg-neutral-950"
        >
          <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-neutral-400">
            <CheckeredFlagIcon className="h-3 w-3" /> Deadline
          </div>
          {/* Common deadlines — one tap, no scrubbing through a date input. */}
          <div className="flex flex-col gap-0.5">
            {quickOptions.map((opt) => {
              const selected = value === opt.date;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => {
                    onChange(opt.date);
                    setOpen(false);
                  }}
                  className={`flex items-center justify-between rounded-md px-2.5 py-1.5 text-[13px] font-medium transition-colors ${
                    selected
                      ? "bg-amber-100 text-amber-800 ring-1 ring-amber-200 dark:bg-amber-950/70 dark:text-amber-200 dark:ring-amber-900"
                      : "text-neutral-700 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-900"
                  }`}
                >
                  <span>{opt.label}</span>
                  <span
                    className={`text-[11px] tabular-nums ${
                      selected
                        ? "text-amber-600 dark:text-amber-300"
                        : "text-neutral-400"
                    }`}
                  >
                    {formatDeadlineShort(opt.date)}
                  </span>
                </button>
              );
            })}
          </div>
          {/* Escape hatch for any other date. */}
          <div className="mt-2.5 mb-1.5 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-neutral-300 dark:text-neutral-600">
            <span className="h-px flex-1 bg-neutral-100 dark:bg-neutral-800" />
            or a specific date
            <span className="h-px flex-1 bg-neutral-100 dark:bg-neutral-800" />
          </div>
          <input
            type="date"
            value={value ?? ""}
            onChange={(e) => onChange(e.target.value || null)}
            className="w-full rounded-md border border-neutral-200 bg-white px-2 py-1 text-[13px] text-neutral-800 outline-none focus:border-amber-400 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200"
          />
          <div className="mt-1.5 text-[10px] leading-snug text-neutral-400">
            Hard deadline — separate from when you plan to do it.
          </div>
          {value ? (
            <button
              type="button"
              onClick={() => {
                onChange(null);
                setOpen(false);
              }}
              aria-label="Clear deadline"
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

function RepeatIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth={2}
      aria-hidden
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M17 2l4 4-4 4M3 11V9a3 3 0 013-3h15M7 22l-4-4 4-4m14-1v2a3 3 0 01-3 3H3"
      />
    </svg>
  );
}

/**
 * How the task repeats. Sits in the schedule's action row with the time and
 * the deadline, because a repeat is a statement about when.
 *
 * The options are `repeatChoices` (`lib/repeat-options.ts`), built on the
 * shared `RECURRENCE_PRESETS` that mobile's Repeat row uses. Picking one
 * writes `recurrence_rule` through the editor's autosave like any other field;
 * "Does not repeat" writes null.
 *
 * Opening the list moves focus to the selected row, so a keyboard user can
 * Tab or Shift-Tab through the choices from where they already are. Escape
 * closes the list and puts focus back on the button.
 */
function RepeatField({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (rule: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  useClickOutside(ref, () => setOpen(false));

  useEffect(() => {
    if (!open) return;
    const selected = ref.current?.querySelector<HTMLButtonElement>(
      '[role="option"][aria-selected="true"]'
    );
    selected?.focus();
  }, [open]);

  const close = useCallback(() => {
    setOpen(false);
    buttonRef.current?.focus();
  }, []);

  const active = !!value;
  const label = repeatButtonLabel(value);
  const popRef = usePopOnChange<HTMLButtonElement>(value, playPickPop);
  const options: PickerOption[] = repeatChoices(value).map((c) => ({
    key: c.key,
    code: "",
    label: c.label,
    selected: c.selected,
    onSelect: () => {
      if (c.rule !== value) onChange(c.rule);
      close();
    },
    accentClass:
      c.rule === null
        ? "bg-neutral-300 dark:bg-neutral-700"
        : "bg-[rgb(var(--dd-accent))]",
  }));

  return (
    <div ref={ref} className="relative">
      <button
        ref={(el) => {
          buttonRef.current = el;
          popRef.current = el;
        }}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={active ? `Repeats: ${label}` : "Repeat"}
        title={active ? `Repeats ${label.toLowerCase()}` : "Make this task repeat"}
        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
          active
            ? "bg-[rgb(var(--dd-accent)/0.1)] text-[rgb(var(--dd-accent-ink))] ring-1 ring-[rgb(var(--dd-accent)/0.25)] hover:bg-[rgb(var(--dd-accent)/0.18)] dark:bg-[rgb(var(--dd-accent)/0.22)] dark:text-[rgb(var(--dd-accent-ink-dark))]"
            : "bg-neutral-50 text-neutral-500 hover:bg-white hover:ring-1 hover:ring-neutral-200 dark:bg-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800"
        }`}
      >
        <RepeatIcon className="h-3.5 w-3.5" />
        <span>{label}</span>
      </button>
      {open ? (
        <PickerPopover
          options={options}
          onClose={close}
          ariaLabel="Repeat options"
          align="right"
        />
      ) : null}
    </div>
  );
}

function ClockIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth={2}
      aria-hidden
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
      />
    </svg>
  );
}

// Every half hour across the day, as "HH:MM". Built once — the time scroller
// renders these as quick-pick rows.
const TIME_SLOTS: string[] = (() => {
  const out: string[] = [];
  for (let h = 0; h < 24; h++) {
    out.push(`${String(h).padStart(2, "0")}:00`);
    out.push(`${String(h).padStart(2, "0")}:30`);
  }
  return out;
})();

// Round wall-clock `now` to the nearest hour, as an "HH:00" slot. Anchors the
// scroller near "now" when it opens (2:03pm → "14:00", 2:45pm → "15:00").
function nearestHourSlot(now: Date): string {
  const h = (now.getHours() + Math.round(now.getMinutes() / 60)) % 24;
  return `${String(h).padStart(2, "0")}:00`;
}

// Optional time-of-day for the scheduled_date "do date". Indigo (the "when" accent),
// distinct from the amber/checkered-flag deadline styling. Only meaningful when
// a scheduled_date is set, so the caller gates rendering on that. Picking is a quick
// scroll through half-hour slots (auto-centered on the hour nearest now); the
// precise native input is tucked behind "Specific time" for the rare case.
// Exported so the task row's inline reschedule popover reuses the exact same
// picker instead of a bare native time input.
export function ScheduledTimeField({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (v: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [showSpecific, setShowSpecific] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  useClickOutside(ref, () => setOpen(false));

  // A value set via the precise input can land off the half-hour grid; in that
  // case anchor the scroller on "now" and force the precise input open (the
  // grid can't represent that value).
  const onGrid = value != null && TIME_SLOTS.includes(value);
  const offGrid = value != null && !onGrid;
  const anchorSlot = onGrid ? value! : nearestHourSlot(new Date());
  const specificVisible = showSpecific || offGrid;

  useEffect(() => {
    if (!open) return;
    // Center the anchor row without scrolling the whole modal.
    const list = listRef.current;
    const anchor = anchorRef.current;
    if (list && anchor) {
      list.scrollTop =
        anchor.offsetTop - list.clientHeight / 2 + anchor.clientHeight / 2;
    }
  }, [open, anchorSlot]);

  const active = !!value;
  // Pops when the value changes. See `lib/happy-motion.ts`.
  const popRef = usePopOnChange<HTMLButtonElement>(value, playPickPop);
  return (
    <div ref={ref} className="relative">
      <button
        ref={popRef}
        type="button"
        onClick={() => {
          // Collapse the precise input each time we (re)open.
          if (!open) setShowSpecific(false);
          setOpen((o) => !o);
        }}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={value ? `At ${formatTimeOfDay(value)}` : "Set a time"}
        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
          active
            ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:text-indigo-300 dark:ring-indigo-900"
            : "bg-neutral-50 text-neutral-500 hover:bg-white hover:ring-1 hover:ring-neutral-200 dark:bg-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800"
        }`}
      >
        <ClockIcon className="h-3.5 w-3.5" />
        <span>{active ? formatTimeOfDay(value!) : "Add time"}</span>
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label="Do time"
          className="dd-pop-in absolute left-0 top-full z-20 mt-2 w-44 rounded-lg border border-neutral-200 bg-white p-2 shadow-[0_12px_24px_rgba(17,24,39,0.10),0_2px_6px_rgba(17,24,39,0.05)] dark:border-neutral-800 dark:bg-neutral-950"
        >
          <div className="mb-1.5 flex items-center gap-1.5 px-1 text-[10px] font-bold uppercase tracking-wider text-neutral-400">
            <ClockIcon className="h-3 w-3" /> Time
          </div>
          <div
            ref={listRef}
            className="max-h-[196px] dd-scroll overflow-y-auto overscroll-contain rounded-md"
          >
            {TIME_SLOTS.map((slot) => {
              const selected = value === slot;
              const isAnchor = slot === anchorSlot;
              return (
                <button
                  key={slot}
                  ref={isAnchor ? anchorRef : undefined}
                  type="button"
                  onClick={() => {
                    onChange(slot);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-[13px] font-medium transition-colors ${
                    selected
                      ? "bg-indigo-500 text-white"
                      : isAnchor
                        ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                        : "text-neutral-700 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-900"
                  }`}
                >
                  <span className="tabular-nums">{formatTimeOfDay(slot)}</span>
                  {isAnchor && !selected ? (
                    <span className="text-[9px] font-bold uppercase tracking-wider text-indigo-400">
                      now
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => setShowSpecific((s) => !s)}
            aria-expanded={specificVisible}
            className="mt-1.5 w-full rounded-md px-2 py-1 text-left text-[11px] font-semibold text-neutral-500 transition-colors hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-900"
          >
            {specificVisible ? "▾ Specific time" : "▸ Specific time"}
          </button>
          {specificVisible ? (
            <input
              type="time"
              value={value ?? ""}
              onChange={(e) => onChange(e.target.value || null)}
              className="mt-1 w-full rounded-md border border-neutral-200 bg-white px-2 py-1 text-[13px] text-neutral-800 outline-none focus:border-indigo-400 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200"
            />
          ) : null}
          {value ? (
            <button
              type="button"
              onClick={() => {
                onChange(null);
                setOpen(false);
              }}
              aria-label="Clear time"
              className="mt-1 inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-red-600 transition-colors hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950"
            >
              × Clear
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// ─── Slash-command input ────────────────────────────────────

type ParsedToken = {
  kind: "priority" | "estimate" | "tag";
  label: string;
  toneClass: string;
  removable?: { tag: string };
};

function SlashCommandInput({
  value,
  onChange,
  onCommit,
  parsedTokens,
  onRemoveTag,
  onAddTag,
  autoFocus,
  selectOnFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  /** Fired on blur / Enter — absorbs a trailing `#token` that `onChange`
   *  intentionally leaves alone while the user is still typing it. */
  onCommit: (v: string) => void;
  parsedTokens: ParsedToken[];
  onRemoveTag: (tag: string) => void;
  onAddTag: (tag: string) => void;
  autoFocus?: boolean;
  /** Select the whole title on mount (draft "New task" → typing replaces it). */
  selectOnFocus?: boolean;
}) {
  const [addingTag, setAddingTag] = useState(false);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const titleRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (addingTag) inputRef.current?.focus();
  }, [addingTag]);

  useEffect(() => {
    if (selectOnFocus) titleRef.current?.select();
  }, [selectOnFocus]);

  const submit = () => {
    const trimmed = draft.trim().replace(/^#/, "");
    if (trimmed) onAddTag(trimmed);
    setDraft("");
  };

  return (
    <div className="rounded-xl border border-neutral-200 bg-white px-3 py-2.5 transition focus-within:border-indigo-400 focus-within:shadow-[0_0_0_2px_rgba(99,102,241,0.18)] dark:border-neutral-800 dark:bg-neutral-950 dark:focus-within:border-indigo-500">
      {/* Title and the add-tag affordance share one row. The add-tag control
          sits inline at the end of the title row, so a task with no tags no
          longer renders an almost-empty second row under the input. */}
      <div className="flex items-center gap-2">
        <input
          ref={titleRef}
          aria-label="Task title"
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={(e) => onCommit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") onCommit(e.currentTarget.value);
          }}
          autoFocus={autoFocus}
          placeholder="Task title or /command…"
          className="min-w-0 flex-1 bg-transparent text-[15px] font-medium text-neutral-900 outline-none placeholder:text-neutral-400 dark:text-neutral-100"
        />
        {addingTag ? (
          <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
            <span>#</span>
            <input
              ref={inputRef}
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value.replace(/[^\w]/g, ""))}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " " || e.key === ",") {
                  e.preventDefault();
                  submit();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setDraft("");
                  setAddingTag(false);
                } else if (e.key === "Backspace" && draft === "") {
                  e.preventDefault();
                  setAddingTag(false);
                }
              }}
              onBlur={() => {
                if (draft.trim()) submit();
                setAddingTag(false);
              }}
              placeholder="tag"
              aria-label="New tag"
              className="w-14 bg-transparent text-[11px] font-semibold outline-none placeholder:text-indigo-300 dark:placeholder:text-indigo-600"
            />
          </span>
        ) : (
          <button
            type="button"
            onClick={() => setAddingTag(true)}
            className="inline-flex shrink-0 items-center rounded border border-dashed border-neutral-300 px-1.5 py-0.5 text-[11px] font-semibold text-neutral-400 transition-colors hover:border-indigo-300 hover:text-indigo-500 dark:border-neutral-700 dark:hover:border-indigo-700"
          >
            + tag
          </button>
        )}
      </div>
      {/* Applied chips (priority / tags / estimate) render only when present —
          no empty chip row on a fresh task. */}
      {parsedTokens.length > 0 ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {parsedTokens.map((t, i) =>
            t.removable ? (
              <span
                key={`tag-${t.removable.tag}-${i}`}
                className={`group inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold ${t.toneClass}`}
              >
                {t.label}
                <button
                  type="button"
                  onClick={() => onRemoveTag(t.removable!.tag)}
                  aria-label={`Remove ${t.label}`}
                  className="-mr-0.5 inline-flex h-3.5 w-3.5 items-center justify-center rounded-sm text-[12px] leading-none text-current opacity-60 transition-opacity hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/15"
                >
                  ×
                </button>
              </span>
            ) : (
              <span
                key={`${t.kind}-${i}`}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold ${t.toneClass}`}
              >
                {t.label}
              </span>
            )
          )}
        </div>
      ) : null}
    </div>
  );
}

// ─── Main modal ─────────────────────────────────────────────

interface TaskEditModalV2Props {
  task: Task;
  /** Projects the task can be assigned to. Powers the Project field. */
  projects?: Project[];
  open: boolean;
  onClose: () => void;
  /**
   * The task was created as a throwaway draft (e.g. "expand" from an empty
   * quick-add). Selects the title on open so it's instantly replaceable, and
   * deletes the task on close if the user never touched it.
   */
  draft?: boolean;
}

/**
 * Public modal. Thin shell that owns *which* task is on screen: the editor can
 * drill from the opened task into a subtask, or climb back to a parent, without
 * ever leaving the modal. The heavy body is keyed on the active task's id so
 * `useAutoSaveTask` re-snapshots cleanly on each hop (a still-pending save on
 * the task we're leaving flushes on unmount).
 */
export function TaskEditModalV2(props: TaskEditModalV2Props) {
  const { task, open } = props;
  const [activeTask, setActiveTask] = useState<Task>(task);

  // Re-root on open, or when the owner swaps in a different task — done in the
  // render phase (not an effect) so an in-place re-render never clobbers a
  // drill-down. `marker` is the (id, open) pair we last rooted on.
  const marker = `${task.id}:${open}`;
  const [rootedMarker, setRootedMarker] = useState(marker);
  if (marker !== rootedMarker) {
    setRootedMarker(marker);
    // Closing shouldn't disturb activeTask (the body is hidden); only re-root
    // while open, on the (possibly new) task the owner handed us.
    if (open) setActiveTask(task);
  }

  return (
    <TaskEditModalBody
      key={activeTask.id}
      {...props}
      task={activeTask}
      // Only the originally-opened task can be a throwaway draft; a task we
      // drilled into is a real, saved row.
      draft={props.draft && activeTask.id === task.id}
      onNavigateTask={setActiveTask}
    />
  );
}

function TaskEditModalBody({
  task,
  projects,
  open,
  onClose,
  draft,
  onNavigateTask,
}: TaskEditModalV2Props & {
  /** Drill the modal to another task (a subtask, or this task's parent). */
  onNavigateTask: (task: Task) => void;
}) {
  const tasksApi = useMemo(() => getTasksApiFor(task.user_id), [task.user_id]);
  const { deleteTasks } = useDeleteTasks();
  const attachmentsApi = useMemo(
    () => getAttachmentsApiFor(task.user_id),
    [task.user_id]
  );
  const locationsApi = useMemo(
    () => getLocationsApiFor(task.user_id),
    [task.user_id]
  );

  // Parent task, resolved when the active task is a subtask, so the top bar can
  // offer a "← parent" way back. Fetched once per task; the button also serves
  // as the navigation target so the click needs no extra round-trip.
  // Starts null every mount; the body is keyed on the task id, so navigating to
  // another task remounts this fresh rather than needing a reset here.
  const [parentTask, setParentTask] = useState<Task | null>(null);
  useEffect(() => {
    const parentId = task.parent_task_id;
    if (!parentId) return;
    let cancelled = false;
    (async () => {
      const { data } = await tasksApi.getById(parentId);
      if (!cancelled) setParentTask(data);
    })();
    return () => {
      cancelled = true;
    };
  }, [task.parent_task_id, tasksApi]);

  // An edit that moves the row (a new date, project or status) is held back
  // from the list until the editor closes, and then played as a move. While
  // the editor is open the list is under a blurred backdrop, so a row that
  // moved there would just be gone when the editor closed. Other edits refresh
  // the list as they save, as before.
  const motion = useRowMotion();
  const editorOpen = useRef(true);
  // The row the list was showing when the editor opened. The list keeps
  // showing it while a move is held.
  const listRow = useRef(task);
  // The task as of the last render, read by `onSaved`, which runs outside a
  // render.
  const latest = useRef(task);
  // The watch the close started for a move whose save had not landed yet.
  // The save's `onSaved` refreshes into it.
  const closingMove = useRef<(() => void) | null>(null);

  const {
    task: current,
    setField,
    undoAll,
    hasChanges,
    status: saveStatus,
    lastError,
    fieldErrors,
    hasUnsavedWork,
    retry,
  } = useAutoSaveTask(task, tasksApi, {
    // Re-run the server components so the list views pick up the row that was
    // just saved. Fires after the PATCH commits, so it never re-reads the stale
    // row the way a close-time refresh did.
    onSaved: () => {
      if (editorOpen.current && movesRow(listRow.current, latest.current)) {
        return;
      }
      const end = closingMove.current ?? motion.begin();
      closingMove.current = null;
      motion.refresh(end);
    },
  });

  useEffect(() => {
    latest.current = current;
  }, [current]);

  // A save still waiting at close is flushed when the body unmounts, and its
  // `onSaved` must then refresh rather than hold. The body is keyed on the
  // task id, so this also runs when the editor drills to another task.
  useEffect(() => {
    // Set here as well as in the ref's initial value: Strict Mode runs this
    // cleanup once on mount in development.
    editorOpen.current = true;
    return () => {
      editorOpen.current = false;
    };
  }, []);

  const [titleDraft, setTitleDraft] = useState(current.title);
  useEffect(() => {
    setTitleDraft(current.title);
  }, [current.title]);

  // Projects created via the inline picker are merged locally so the Project
  // field can show them immediately; the refresh on close reconciles.
  // Declared above `absorbTitle` because a typed `#name` is matched against
  // this list, inline-created projects included.
  const [createdProjects, setCreatedProjects] = useState<Project[]>([]);
  const allProjects = useMemo(
    () => [...(projects ?? []), ...createdProjects],
    [projects, createdProjects]
  );
  // Drives every accent on the cover. Null is a first-class case, not a
  // failure — an unfiled task gets the app's own indigo rather than a hole
  // where the banner should be.
  const currentProject = useMemo(
    () =>
      current.project_id
        ? allProjects.find((p) => p.id === current.project_id) ?? null
        : null,
    [allProjects, current.project_id]
  );

  /**
   * Pull `#token` shortcuts out of the title and into their real fields.
   * Returns true when something was consumed.
   *
   * Declared here, above `handleClose`, so the close path can call it directly.
   */
  const absorbTitle = (v: string, flushTrailing = false): boolean => {
    const {
      stripped,
      tags: extracted,
      priority: extractedPriority,
      durationMinutes: extractedDuration,
      projectId: extractedProjectId,
    } = extractTitleShortcuts(v, flushTrailing, allProjects);
    const consumed =
      extracted.length > 0 ||
      extractedPriority !== undefined ||
      extractedDuration !== undefined ||
      extractedProjectId !== undefined;
    if (consumed) {
      if (extracted.length > 0) {
        const existing = new Set(current.tags);
        const fresh = extracted.filter((t) => !existing.has(t));
        if (fresh.length > 0) setField("tags", [...current.tags, ...fresh]);
      }
      if (extractedPriority) setField("priority", extractedPriority);
      if (extractedDuration) setField("duration_minutes", extractedDuration);
      if (extractedProjectId) setField("project_id", extractedProjectId);
      setTitleDraft(stripped);
      if (stripped !== current.title) setField("title", stripped);
    } else if (v !== current.title) {
      // Only write on a real change. Blur now runs this on every focus loss,
      // and an unconditional `setField` marked an untouched task dirty — which
      // flipped the header's save indicator, fired a pointless PATCH, and made
      // `hasChanges` true so `closeNow` would stop cleaning up an abandoned
      // draft.
      setTitleDraft(v);
      setField("title", v);
    }
    return consumed;
  };

  const handleTitleChange = (v: string) => {
    absorbTitle(v);
  };

  /** Blur / Enter: the user is done with the last token, so absorb it even
   *  without the trailing space that `handleTitleChange` waits for. */
  const handleTitleCommit = (v: string) => {
    absorbTitle(v, true);
  };

  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const [busyness, setBusyness] = useState<DayBusyness[]>([]);
  useEffect(() => {
    if (!open) return;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const sow = startOfWeek(today);
    const end = new Date(sow);
    end.setDate(end.getDate() + 13);
    const startStr = ymd(sow);
    const endStr = ymd(end);
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/calendar/busyness?start=${startStr}&end=${endStr}`
        );
        if (!res.ok) return;
        const json = (await res.json()) as { days: DayBusyness[] };
        if (!cancelled) setBusyness(json.days ?? []);
      } catch {
        // Calendar fetch failed; keep busyness empty.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  // Shares whichever task is on screen — the one drilled into, not the one the
  // editor was opened on.
  const copyLinkFor = useCopyTaskLink();
  const copyLink = useCallback(
    () => copyLinkFor(task.id),
    [copyLinkFor, task.id]
  );

  // A save that failed and whose edit the server still doesn't have. `lastError`
  // is only cleared by a success, so this stays true across the user typing
  // again after a failure — which is exactly when closing would lose the most.
  // A merely *pending* save isn't in here: `flushOnExit` persists those, and
  // prompting during the 250ms debounce would fire on every close.
  const closeWouldLoseWork = hasUnsavedWork && lastError !== null;

  const closeNow = useCallback(() => {
    // A throwaway draft the user opened but never edited: drop it instead of
    // leaving an orphaned "New task" behind.
    if (draft && !hasChanges) {
      void tasksApi.delete(task.id);
    }
    // Measure the list before the editor leaves it, so a held move plays
    // from the layout the user is about to see.
    const end = motion.begin();
    const moving = movesRow(listRow.current, current);
    // The row stays where it was until the server answers, so dim it to say
    // the edit was heard.
    if (moving) motion.dim(task.id);
    onClose();
    if (moving && (saveStatus === "pending" || saveStatus === "saving")) {
      // The last save goes out as the body unmounts. A refresh now could read
      // the row before it lands, so that save's `onSaved` plays the move.
      closingMove.current = end;
      motion.refresh(motion.begin());
    } else {
      motion.refresh(end);
    }
  }, [
    draft,
    hasChanges,
    tasksApi,
    task.id,
    onClose,
    motion,
    current,
    saveStatus,
  ]);

  // Closing, once the title has had its chance to absorb. Prompts instead when
  // an edit the server never took would go with the modal.
  const attemptClose = useCallback(() => {
    if (closeWouldLoseWork) {
      setConfirmingClose(true);
      return;
    }
    closeNow();
  }, [closeWouldLoseWork, closeNow]);

  const handleClose = useCallback(() => {
    // Esc / the Close button unmount the title input, and React does not fire
    // `onBlur` on unmount — so absorb a trailing `#token` here too. The absorb
    // is a state update and the autosave reads its task through a ref synced in
    // an effect; closing in this same tick would unmount before that effect
    // runs and `flushOnExit` would persist the pre-absorb title. Yield one task
    // so React commits first.
    //
    // The absorb runs *before* the unsaved-work check either way: it's the last
    // edit the user made, and it deserves the same guard as any other.
    if (absorbTitle(titleDraft, true)) {
      setTimeout(attemptClose, 0);
      return;
    }
    attemptClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `absorbTitle` is
    // redefined every render; `titleDraft` is the only input that matters here.
  }, [attemptClose, titleDraft]);

  // The tab going away takes the edit with it, and no in-app confirm can catch
  // that. `flushOnExit` never runs on a real navigation away.
  useEffect(() => {
    if (!open || !closeWouldLoseWork) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Legacy signal — some browsers still require a non-empty returnValue.
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [open, closeWouldLoseWork]);

  const handleDelete = useCallback(async () => {
    setDeleting(true);
    // Close before the write, not after it. The row this task has in the list
    // behind the modal is about to start leaving, and that animation only helps
    // if it is seen — held until the delete resolved, the modal would
    // still be covering the list for the first half of it.
    //
    // `closeNow`, not `handleClose`: the row is gone, so there is no unsaved
    // edit left to warn about — prompting to rescue a deleted task's notes
    // would be nonsense.
    closeNow();
    // Deleting from here used to be the one delete in the app with no undo
    // toast at all: the modal shut and the task was gone, permanently, with
    // nothing offering it back. It goes through the same door as every other
    // delete now.
    await deleteTasks([current]);
  }, [deleteTasks, current, closeNow]);

  // Reset the confirmations and overflow menu whenever the modal closes
  // so none of them reappear pre-opened on the next launch.
  useEffect(() => {
    if (!open) {
      setConfirmingDelete(false);
      setConfirmingClose(false);
      setDeleting(false);
      setMenuOpen(false);
    }
  }, [open]);

  // Keyboard shortcuts
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // While a confirmation is up, it owns the keyboard.
      if (confirmingDelete) return;
      if (confirmingClose) {
        // Esc backs out of the prompt rather than dismissing the editor under
        // it — otherwise the guard could be escaped with the very key it exists
        // to intercept.
        if (e.key === "Escape") setConfirmingClose(false);
        return;
      }
      if (e.key === "Escape") {
        // The overflow menu owns Esc while it's open — back out of the menu
        // rather than dismissing the whole editor under it.
        if (menuOpen) {
          setMenuOpen(false);
          return;
        }
        handleClose();
        return;
      }
      // Deliberately ahead of the input/textarea bail below: the title field
      // holds focus the moment the editor opens, so a copy-link shortcut that
      // only worked outside it would never fire in practice.
      if (isCopyLinkShortcut(e)) {
        e.preventDefault();
        void copyLink();
        return;
      }
      // Skip shortcuts if focused in input/textarea
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key >= "1" && e.key <= "4") {
        setField(
          "priority",
          (`p${e.key}` as TaskPriority)
        );
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    open,
    handleClose,
    setField,
    confirmingDelete,
    confirmingClose,
    menuOpen,
    copyLink,
  ]);

  // Esc cancels the delete confirmation (captured so it never reaches the
  // main modal's Esc-to-close handler).
  useEffect(() => {
    if (!confirmingDelete) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !deleting) {
        e.preventDefault();
        e.stopPropagation();
        setConfirmingDelete(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [confirmingDelete, deleting]);

  // Above the early return: a hook after it would change the hook count when
  // `open` flips, and React throws on that.
  const backdrop = useBackdropDismiss<HTMLDivElement>(handleClose);

  if (!open) return null;

  const onPickDate = (date: string) => {
    setField("scheduled_date", date);
  };

  // Tags only. Priority and estimate used to appear here as chips too, which
  // made them the third and fourth place on screen claiming the same two
  // values — the stripe and the rail say it above, and `#p1`/`#xs` typed into
  // the title still route to the real fields, they just land in the header
  // now rather than echoing back as a chip.
  const tokens: ParsedToken[] = current.tags.map((tag) => ({
    kind: "tag" as const,
    label: `#${tag}`,
    toneClass:
      "bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300",
    removable: { tag },
  }));

  const handleRemoveTag = (tag: string) => {
    setField(
      "tags",
      current.tags.filter((t) => t !== tag)
    );
  };

  /**
   * The "+ tag" control classifies what it is given exactly as a typed
   * `#token` in the title would — so `personal` here files the task into the
   * Personal project, and `p1` sets the priority, rather than minting a tag
   * that happens to spell either.
   */
  const handleAddTag = (token: string) => {
    const classified = classifyShortcutToken(token, allProjects);
    switch (classified.kind) {
      case "estimate":
        setField("duration_minutes", classified.durationMinutes);
        return;
      case "priority":
        setField("priority", classified.priority);
        return;
      case "project":
        setField("project_id", classified.projectId);
        return;
      default:
        if (current.tags.includes(classified.tag)) return;
        setField("tags", [...current.tags, classified.tag]);
    }
  };

  return (
    <>
    {/* data-no-dnd: this overlay renders inside a draggable task row's React
        subtree, so pointer gestures here (e.g. selecting the title text) would
        otherwise bubble to the row's drag sensor and yank the modal away. The
        custom sensors in lib/dnd-sensors skip activation inside this marker. */}
    <div
      data-no-dnd
      className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/30 p-3 backdrop-blur-sm sm:p-6"
      {...backdrop}
    >
      <div
        className="flex max-h-[calc(100dvh-1.5rem)] w-[660px] max-w-full flex-col overflow-hidden rounded-2xl bg-white shadow-[0_24px_60px_rgba(17,24,39,0.10),0_4px_12px_rgba(17,24,39,0.04)] sm:max-h-[90vh] dark:bg-neutral-950"
        // Every accent below this point — the selected day, the runway, the
        // "Tomorrow" headline, the time chip — resolves through these, so an
        // amber project is amber all the way down rather than only in its
        // banner. Priority is deliberately NOT on this ramp: red has to mean
        // urgent in Health exactly as it does in Home.
        style={accentVars(currentProject?.color ?? null)}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Priority owns the modal's top edge, and the cover carries the
            project and the estimate. Both sit outside the scroll region: they
            are what the task *is*, so they shouldn't scroll away from it. */}
        <PriorityStripe
          value={current.priority}
          onChange={(p) => setField("priority", p)}
        />
        <TaskCover
          project={currentProject}
          projects={allProjects}
          userId={current.user_id}
          onChangeProject={(id) => setField("project_id", id)}
          onProjectCreated={(p) => setCreatedProjects((prev) => [...prev, p])}
          priority={current.priority}
          onChangePriority={(p) => setField("priority", p)}
          estimateMinutes={current.duration_minutes}
          onChangeEstimate={(m) => setField("duration_minutes", m)}
        />

        {/* Top bar */}
        <div className="flex items-center justify-between gap-3 border-b border-neutral-100 bg-white px-4 py-2.5 dark:border-neutral-900 dark:bg-neutral-950">
          <div className="flex min-w-0 items-center gap-3">
            {/* When the open task is a subtask, offer a way back up to its
                parent — the modal drills in place, so this is the climb-out. */}
            {current.parent_task_id ? (
              <button
                type="button"
                onClick={() => {
                  if (parentTask) onNavigateTask(parentTask);
                }}
                disabled={!parentTask}
                title={
                  parentTask
                    ? `Back to “${parentTask.title}”`
                    : "Back to parent task"
                }
                className="inline-flex min-w-0 items-center gap-1 rounded-md px-1.5 py-1 text-[12px] font-medium text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-indigo-600 disabled:cursor-default disabled:opacity-60 dark:text-neutral-400 dark:hover:bg-neutral-900 dark:hover:text-indigo-400"
              >
                <span aria-hidden className="shrink-0">
                  ←
                </span>
                <span className="truncate">
                  {parentTask ? parentTask.title : "Parent task"}
                </span>
              </button>
            ) : null}
            <SaveStatusDot status={saveStatus} error={lastError} />
          </div>
          <div className="flex shrink-0 items-center gap-3.5">
            {/* Always rendered so the top bar height is stable; toggled via
              opacity + pointer-events so the layout below it doesn't shift
              when the user starts editing. */}
            <button
              type="button"
              onClick={undoAll}
              tabIndex={hasChanges ? 0 : -1}
              aria-hidden={!hasChanges}
              className={`inline-flex items-center gap-1.5 rounded-md border border-neutral-200 px-2.5 py-1 text-[11px] font-semibold text-neutral-500 transition-opacity hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-700 dark:border-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-900 ${
                hasChanges ? "opacity-100" : "opacity-0 pointer-events-none"
              }`}
            >
              <span>↶</span>Undo all changes
            </button>
            {/* The task on screen has an address (`?task=<id>` while the editor
                is open); this hands out the canonical /task/<id> form of it. */}
            <button
              type="button"
              onClick={copyLink}
              aria-label="Copy link to task"
              title="Copy link to task (⇧⌘C)"
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-900"
            >
              <svg
                aria-hidden
                className="h-3.5 w-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
              >
                <path d="M10 14a3.5 3.5 0 005 0l3-3a3.5 3.5 0 00-5-5l-1 1M14 10a3.5 3.5 0 00-5 0l-3 3a3.5 3.5 0 005 5l1-1" />
              </svg>
            </button>
            <TaskMenu
              open={menuOpen}
              onOpenChange={setMenuOpen}
              onDelete={() => setConfirmingDelete(true)}
            />
          </div>
        </div>

        {/* Outside the scroll region below, so a failure can't be scrolled out
            of sight while the user carries on editing. */}
        {saveStatus === "error" && lastError ? (
          <SaveErrorBanner message={lastError.message} onRetry={retry} />
        ) : null}

        {/* Scrollable region — keeps the modal within the viewport on short
            screens (phones) instead of overflowing off the bottom. */}
        <div className="min-h-0 flex-1 dd-scroll overflow-y-auto">
        {/* Input — the completion circle sits to the left of the title, the
            same arrangement as a task row in the list. The wrapper pins it to
            the title's line so it doesn't drift when tags wrap the input to a
            second row. */}
        <div className="flex items-start gap-3 border-b border-neutral-100 bg-neutral-50 px-4 py-3 dark:border-neutral-900 dark:bg-neutral-900/50">
          {/* pt matches the input card's own top inset (1px border + py-2.5),
              so the circle lands on the title's line and stays there when the
              chip row appears underneath. */}
          <div className="shrink-0 pt-[11px]">
            <CompleteToggle
              status={current.status}
              onChange={(s) => setField("status", s)}
            />
          </div>
          <div className="min-w-0 flex-1">
            <SlashCommandInput
              value={titleDraft}
              onChange={handleTitleChange}
              onCommit={handleTitleCommit}
              parsedTokens={tokens}
              onRemoveTag={handleRemoveTag}
              onAddTag={handleAddTag}
              autoFocus
              selectOnFocus={draft}
            />
          </div>
          {/* Same top inset as the circle opposite, so both land on the
              title's line and stay there when the tag row wraps under it. */}
          <div className="shrink-0 pt-[7px]">
            <StatusField
              value={current.status}
              onChange={(s) => setField("status", s)}
            />
          </div>
        </div>

        {/* Body */}
        <div className="flex flex-col gap-5 px-5 py-4">
          {/* DATE calendar. Relative reading first and large: on a personal
              list "tomorrow" is the answer and "Tuesday, August 5th" is the
              receipt, so the receipt is the one set small. */}
          <div>
            <div className="mb-2.5 flex items-baseline gap-2.5">
              <span className="text-[22px] font-bold leading-none tracking-tight text-[rgb(var(--dd-accent-ink))] dark:text-[rgb(var(--dd-accent-ink-dark))]">
                {current.scheduled_date
                  ? capitalizeFirst(formatRelativeDay(current.scheduled_date))
                  : "Not scheduled"}
              </span>
              {current.scheduled_date ? (
                <span className="text-[13px] font-medium text-neutral-500 dark:text-neutral-400">
                  {formatFullDate(current.scheduled_date)}
                </span>
              ) : null}
              {current.scheduled_date && current.scheduled_time ? (
                <span className="rounded-md bg-[rgb(var(--dd-accent)/0.12)] px-1.5 py-0.5 text-[12px] font-semibold text-[rgb(var(--dd-accent-ink))] dark:bg-[rgb(var(--dd-accent)/0.24)] dark:text-[rgb(var(--dd-accent-ink-dark))]">
                  {formatTimeOfDay(current.scheduled_time)}
                </span>
              ) : null}
            </div>
            <ScheduleCalendar
              scheduledDate={current.scheduled_date}
              scheduledTime={current.scheduled_time}
              deadlineDate={current.deadline_date}
              busyness={busyness}
              onPickDate={onPickDate}
              onChangeScheduledTime={(v) => setField("scheduled_time", v)}
              onChangeDeadlineDate={(v) => setField("deadline_date", v)}
              recurrenceRule={current.recurrence_rule}
              onChangeRecurrenceRule={(rule) =>
                setField("recurrence_rule", rule)
              }
            />
          </div>

          {/* Subtasks */}
          <SubtasksSection
            parentTask={current}
            tasksApi={tasksApi}
            onOpenSubtask={onNavigateTask}
          />

          {/* Notes */}
          <div>
            <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-neutral-400">
              Notes
            </div>
            <NotesField
              value={current.description}
              onChange={(v) => setField("description", v)}
              error={fieldErrors.description}
            />
          </div>

          {/* Attachments */}
          <AttachmentsSection taskId={current.id} api={attachmentsApi} />

          {/* Places — last, like the mobile editor's folded row: most tasks
              have none, and the ones that do are answering "where", which
              only matters once the what and the when are settled. */}
          <LocationSection taskId={current.id} api={locationsApi} />
        </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-neutral-100 bg-neutral-50 px-4 py-3 dark:border-neutral-900 dark:bg-neutral-900/50">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5 text-[11px] text-neutral-400">
              <Kbd>1</Kbd>-<Kbd>4</Kbd>
              <span className="mx-1">priority</span>
              <Kbd>Esc</Kbd>
              <span className="mx-1">close</span>
            </div>
          </div>
          <CloseButton onClick={handleClose} />
        </div>
      </div>
    </div>
    {confirmingDelete ? (
      <ConfirmDeleteDialog
        title={current.title}
        deleting={deleting}
        onCancel={() => {
          if (!deleting) setConfirmingDelete(false);
        }}
        onConfirm={() => {
          if (!deleting) void handleDelete();
        }}
      />
    ) : null}
    {confirmingClose ? (
      <ConfirmDiscardDialog
        reason={lastError?.message ?? null}
        onCancel={() => setConfirmingClose(false)}
        onRetry={() => {
          setConfirmingClose(false);
          retry();
        }}
        onDiscard={() => {
          setConfirmingClose(false);
          closeNow();
        }}
      />
    ) : null}
    </>
  );
}

/**
 * Last stop before an edit the server never took disappears with the modal.
 *
 * Closing used to be silent here: a failed save left the edit in local state
 * only, and the component unmounting threw it away with nothing said. Retry is
 * the default action because it's usually what fixes it — discarding is the
 * deliberate choice, and it's spelled out as one.
 */
function ConfirmDiscardDialog({
  reason,
  onCancel,
  onRetry,
  onDiscard,
}: {
  reason: string | null;
  onCancel: () => void;
  onRetry: () => void;
  onDiscard: () => void;
}) {
  const backdrop = useBackdropDismiss<HTMLDivElement>(onCancel);
  return (
    <div
      data-no-dnd
      className="fixed inset-0 z-[60] flex items-center justify-center bg-neutral-900/40 p-4 backdrop-blur-sm"
      {...backdrop}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-discard-title"
        className="w-[min(27rem,calc(100vw-2rem))] overflow-hidden rounded-2xl bg-white shadow-[0_24px_60px_rgba(17,24,39,0.18),0_4px_12px_rgba(17,24,39,0.08)] dark:bg-neutral-950 dark:ring-1 dark:ring-white/10"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 pb-5 pt-6">
          <h2
            id="confirm-discard-title"
            className="text-[17px] font-bold tracking-tight text-neutral-900 dark:text-neutral-50"
          >
            This task hasn’t saved
          </h2>
          <p className="mt-2 text-[13px] leading-relaxed text-neutral-500 dark:text-neutral-400">
            {reason
              ? `${reason} Closing now loses that change.`
              : "The last change couldn’t be saved. Closing now loses it."}
          </p>
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-neutral-100 bg-neutral-50 px-5 py-3.5 dark:border-neutral-900 dark:bg-neutral-900/50">
          <button
            type="button"
            onClick={onDiscard}
            className="rounded-lg px-3.5 py-2 text-[13px] font-semibold text-red-600 transition-colors hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
          >
            Close anyway
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg px-3.5 py-2 text-[13px] font-semibold text-neutral-600 transition-colors hover:bg-neutral-200/70 dark:text-neutral-300 dark:hover:bg-neutral-800"
          >
            Keep editing
          </button>
          <button
            type="button"
            autoFocus
            onClick={onRetry}
            className="rounded-lg bg-indigo-600 px-3.5 py-2 text-[13px] font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700 dark:hover:bg-indigo-500"
          >
            Retry save
          </button>
        </div>
      </div>
    </div>
  );
}

function ConfirmDeleteDialog({
  title,
  deleting,
  onCancel,
  onConfirm,
}: {
  title: string;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const trimmed = title.trim();
  const backdrop = useBackdropDismiss<HTMLDivElement>(onCancel);
  return (
    <div
      data-no-dnd
      className="fixed inset-0 z-[60] flex items-center justify-center bg-neutral-900/40 p-4 backdrop-blur-sm"
      {...backdrop}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-delete-title"
        className="w-[min(25rem,calc(100vw-2rem))] overflow-hidden rounded-2xl bg-white shadow-[0_24px_60px_rgba(17,24,39,0.18),0_4px_12px_rgba(17,24,39,0.08)] dark:bg-neutral-950 dark:ring-1 dark:ring-white/10"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 pb-5 pt-6">
          <h2
            id="confirm-delete-title"
            className="text-[17px] font-bold tracking-tight text-neutral-900 dark:text-neutral-50"
          >
            Delete task?
          </h2>
          <p className="mt-2 text-[13px] leading-relaxed text-neutral-500 dark:text-neutral-400">
            The{" "}
            <span className="font-semibold text-neutral-700 dark:text-neutral-200">
              {trimmed ? trimmed : "untitled"}
            </span>{" "}
            task will be permanently deleted.
          </p>
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-neutral-100 bg-neutral-50 px-5 py-3.5 dark:border-neutral-900 dark:bg-neutral-900/50">
          <button
            type="button"
            onClick={onCancel}
            disabled={deleting}
            className="rounded-lg px-3.5 py-2 text-[13px] font-semibold text-neutral-600 transition-colors hover:bg-neutral-200/70 disabled:opacity-50 dark:text-neutral-300 dark:hover:bg-neutral-800"
          >
            Cancel
          </button>
          <button
            type="button"
            autoFocus
            onClick={onConfirm}
            disabled={deleting}
            className="rounded-lg bg-red-600 px-3.5 py-2 text-[13px] font-semibold text-white shadow-sm transition-colors hover:bg-red-700 disabled:cursor-default disabled:opacity-60 dark:hover:bg-red-500"
          >
            {deleting ? "Deleting…" : "Delete"}
          </button>
        </div>
      </div>
    </div>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex rounded border border-neutral-200 bg-white px-1.5 py-[1px] text-[10px] font-mono text-neutral-600 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-400">
      {children}
    </span>
  );
}
