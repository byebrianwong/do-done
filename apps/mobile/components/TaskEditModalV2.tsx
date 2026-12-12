/**
 * Mobile task edit modal V2 — round-7 design.
 * See docs/task-input-design/round7-mobile.html for the visual reference.
 *
 * Mirrors apps/web/src/components/task-edit-modal-v2.tsx but uses React
 * Native primitives. The autosave hook (useAutoSaveTask from
 * @do-done/api-client) is shared between web and mobile, so behavior is
 * identical.
 *
 * Calendar events (hollow dots in the web modal) are not fetched on
 * mobile — that requires a server-side gcal proxy and is deferred.
 * Mobile busyness shows tasks only.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Alert,
  Animated,
  BackHandler,
  Keyboard,
  Modal,
  View,
  Text,
  TextInput,
  Pressable,
  ScrollView,
  StyleSheet,
  Platform,
  useWindowDimensions,
} from "react-native";
import {
  PRIORITY_CONFIG,
  RECURRENCE_PRESETS,
  recurrenceShortLabel,
  STATUS_CONFIG,
  STATUS_ORDER,
  TASK_DESCRIPTION_MAX_LENGTH,
  appendTranscript,
  classifyShortcutToken,
  datesBetweenLocalISO,
  extractTitleShortcuts,
  formatFullDate,
  formatRelativeDay,
  formatTimeOfDay,
  hashString,
  locationReminderLabel,
  TASK_DELETE_EXIT_MS,
  hexToRgb,
  shiftHue,
  type Project,
  type Task,
  type TaskPriority,
  type TaskStatus,
} from "@do-done/shared";
import {
  useAutoSaveTask,
  BusynessApi,
  type DayBusyness,
  type SaveStatus,
  type TasksApi,
} from "@do-done/api-client";
import { guardTasksApi } from "@/lib/guard-tasks-api";
import { supabase } from "@/lib/supabase";
import {
  cachedSubtasks,
  cachedTask,
  createProject,
  deleteTask,
  invalidateTasks,
  patchSavedTask,
  restoreTasks,
  toggleComplete,
  useProjects,
} from "@/lib/task-queries";
import {
  appendSubtask,
  applySubtaskStatus,
  draftAfterFailedAdd,
  nextSubtaskStatus,
  reinsertSubtask,
  removeSubtask,
  revertSubtaskStatus,
} from "@/lib/subtask-edits";
import {
  createEditorReconciler,
  type EditorReconciler,
} from "@/lib/editor-reconcile";
import { useUndoToast } from "./UndoToast";
import {
  useTaskLocations,
  type TaskLocationLink,
} from "@/lib/location-queries";
import { ProjectPickerSheet } from "./ProjectPickerSheet";
import { BottomSheet, useRunAfterDismiss } from "./BottomSheet";
import { LocationReminderSheet } from "./LocationReminderSheet";
import { LinkifiedText } from "./LinkifiedText";
import { AttachmentsSection } from "./TaskAttachments";
import { FindTimeSheet, type SlotPick } from "./FindTimeSheet";
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from "react-native-gesture-handler";
// Aliased: this module already uses RN's own `Animated` for the ambient
// decorations (the save dot, the calendar's wave), which stay on the JS driver
// because nothing about them is under a finger. The sheet itself does not.
import Reanimated, {
  Easing,
  FadeIn,
  FadeInLeft,
  FadeInRight,
  FadeOut,
  LayoutAnimationConfig,
  LinearTransition,
  ReduceMotion,
  type SharedValue,
  runOnJS,
  useAnimatedKeyboard,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { hapticLight, hapticMedium, hapticSuccess } from "@/lib/haptics";
import { revealScrollDelta } from "@/lib/keyboard-reveal";
import { OVERLAY_Z_INDEX, RootPortal } from "./RootOverlay";
import {
  RETURN_SPRING,
  SHEET_CLOSE_MS,
  SHEET_HEIGHT_RATIO,
  SHEET_OPEN_MS,
  backdropOpacity,
  closeDurationMs,
  dragTranslation,
  dragVerdict,
  shouldDismiss,
} from "@/lib/sheet-motion";
import { ProjectIcon } from '@/components/ProjectIcon';
import { makeStyles, useColors, useLift } from "@/lib/use-theme";

// ─── Constants ──────────────────────────────────────────────

/**
 * Motion inside the sheet's body. When a section changes height, the sections
 * below it glide to their new place (`BODY_LAYOUT`) instead of jumping there,
 * and content that arrives after the sheet has opened fades in. Both are short,
 * because each one answers a tap.
 *
 * `ReduceMotion.System` is Reanimated's default, stated here so it is not lost:
 * with Reduce Motion on, every one of these lands on its end state at once.
 */
const BODY_LAYOUT = LinearTransition.duration(200).reduceMotion(
  ReduceMotion.System
);
const BODY_FADE_IN = FadeIn.duration(180).reduceMotion(ReduceMotion.System);
const BODY_FADE_OUT = FadeOut.duration(120).reduceMotion(ReduceMotion.System);
/** Drilling into a subtask slides the new body in from the right; climbing back to the parent, from the left. */
const DRILL_IN = FadeInRight.duration(220).reduceMotion(ReduceMotion.System);
const DRILL_OUT = FadeInLeft.duration(220).reduceMotion(ReduceMotion.System);

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];

// Derived, not restated. This map used to be a hand-kept copy that had drifted
// *ahead* of the shared constant — it already carried the CVD-safe ramp while
// PRIORITY_CONFIG was still on red/orange/yellow, so the editor and the task
// row beside it drew different colours for the same priority.
export const PRIORITY_COLORS: Record<TaskPriority, string> = {
  p1: PRIORITY_CONFIG.p1.color,
  p2: PRIORITY_CONFIG.p2.color,
  p3: PRIORITY_CONFIG.p3.color,
  p4: PRIORITY_CONFIG.p4.color,
};

// Coloured by exception: red and amber mean something, and everything at or
// below Medium draws nothing at all. Most tasks on a personal list never get a
// priority, so a permanently lit stripe would stop being read — and a grey one
// (which is what this used to draw) reads as a stray divider between the
// sheet's rounded top and the banner rather than as a signal about the task.
const PRIORITY_STRIPE_COLORS: Record<TaskPriority, string> = {
  p1: PRIORITY_CONFIG.p1.color,
  p2: PRIORITY_CONFIG.p2.color,
  p3: "transparent",
  p4: "transparent",
};

/**
 * Fallback identity for a task with no project: the app's own accent. It
 * stands in for a project's colour, so it is treated as data like one (drawn
 * raw on the cover, lifted as text), not read from the theme.
 */
const NO_PROJECT_COLOR = "#6366f1";

export const ESTIMATE_BUCKETS = [30, 60, 120, 240, 480, 960];

/** `formatRelativeDay` returns lowercase prose; the headline wants a sentence. */
function capitalizeFirst(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** "45m" / "2h" — the compact reading the meta field prints. */
export function estimateLabel(minutes: number | null): string {
  if (!minutes) return "None";
  if (minutes < 60) return `${minutes}m`;
  const hours = minutes / 60;
  return `${Number.isInteger(hours) ? hours : hours.toFixed(1)}h`;
}

export function estimateBarIndex(minutes: number | null): number {
  if (!minutes) return -1;
  if (minutes <= 30) return 0;
  if (minutes <= 60) return 1;
  if (minutes <= 120) return 2;
  if (minutes <= 240) return 3;
  if (minutes <= 480) return 4;
  return 5;
}

function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function startOfWeek(d: Date): Date {
  const out = new Date(d);
  out.setHours(0, 0, 0, 0);
  out.setDate(out.getDate() - out.getDay());
  return out;
}

function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

// n can be negative to step backward. Always lands on the 1st.
function addMonths(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth() + n, 1);
}

function sameMonth(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth();
}

// A 6-week (42-cell) grid covering `viewMonth`, padded with the tail of the
// previous month and the head of the next so every row is full. `outside`
// flags days that spill over from the adjacent months.
function monthGridRows(
  viewMonth: Date
): { date: string; weekday: number; outside: boolean }[][] {
  const first = startOfMonth(viewMonth);
  const gridStart = new Date(first);
  gridStart.setDate(gridStart.getDate() - first.getDay());
  const rows: { date: string; weekday: number; outside: boolean }[][] = [];
  for (let w = 0; w < 6; w++) {
    const row: { date: string; weekday: number; outside: boolean }[] = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(gridStart);
      d.setDate(gridStart.getDate() + w * 7 + i);
      row.push({
        date: ymd(d),
        weekday: i,
        outside: d.getMonth() !== viewMonth.getMonth(),
      });
    }
    rows.push(row);
  }
  return rows;
}

function dotWidth(minutes: number): number {
  if (minutes <= 30) return 3;
  if (minutes <= 60) return 5;
  if (minutes <= 120) return 8;
  if (minutes <= 240) return 12;
  return 17;
}

// `#token` absorption lives in `@do-done/shared` as `extractTitleShortcuts`,
// shared with the web title field. The local copy that used to sit here only
// ever produced tags, so `#p1` became a tag literally named "p1" and `#xs` a
// tag named "xs" — and since it runs on every keystroke it stripped the token
// before `parseTaskInput` could classify it at submit.

export function shortDateLabel(date: string | null): string {
  if (date) {
    const d = new Date(date + "T00:00:00");
    return d.toLocaleDateString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
  }
  return "Not scheduled";
}

// ─── Sub-components ─────────────────────────────────────────

// ── Picker option metadata ─────────────────────────────

export const PRIORITY_PICKER_OPTIONS: { value: TaskPriority; code: string; label: string }[] = [
  { value: "p1", code: "P1", label: "Urgent" },
  { value: "p2", code: "P2", label: "High" },
  { value: "p3", code: "P3", label: "Medium" },
  { value: "p4", code: "P4", label: "Low" },
];

export const ESTIMATE_PICKER_OPTIONS: {
  minutes: number;
  code: string;
  label: string;
}[] = [
  { minutes: 30, code: "XS", label: "30 min or less" },
  { minutes: 60, code: "S", label: "~1 hr" },
  { minutes: 120, code: "M", label: "~2 hr" },
  { minutes: 240, code: "ML", label: "~4 hr" },
  { minutes: 480, code: "L", label: "~8 hr" },
  { minutes: 960, code: "XL", label: "16 hrs or more" },
];

// ─── Project identity: the cover ───────────────────────────
//
// Same idea as the web editor: the banner's colour, emoji and texture come
// from the task's project, so a task says which part of your life it belongs
// to before you've read its title. Nothing new is stored — `projects.color`
// and `projects.icon` already exist.
//
// Built from plain Views on purpose. A real gradient would mean
// `expo-linear-gradient` and a texture would mean `react-native-svg`; both are
// native modules, and adding one turns every future change to this screen into
// an EAS rebuild instead of an OTA update. A stack of flat bands is cheap,
// ships over the air, and at this size is indistinguishable from the real
// thing.

const COVER_BANDS = 12;

/** Interpolate a hex ramp into `COVER_BANDS` steps for the faux gradient. */
function coverBands(base: string): string[] {
  const from = hexToRgb(base) ?? hexToRgb(NO_PROJECT_COLOR)!;
  const to = hexToRgb(shiftHue(base, 14, 0.16)) ?? from;
  return Array.from({ length: COVER_BANDS }, (_, i) => {
    const t = i / (COVER_BANDS - 1);
    const [r, g, b] = from.map((c, j) => Math.round(c + (to[j] - c) * t));
    return `rgb(${r}, ${g}, ${b})`;
  });
}

/**
 * Three translucent discs, positioned and sized from the project id. This is
 * the mobile stand-in for the web's repeating textures: colour alone can't
 * separate two projects that sit near each other on the wheel, and the discs
 * give each project a layout of its own that survives at thumbnail size.
 */
function coverBlobs(projectId: string | null): {
  left: string;
  top: number;
  size: number;
}[] {
  const h = hashString(projectId ?? "none");
  return [0, 1, 2].map((i) => {
    const n = (h >> (i * 5)) & 31;
    return {
      left: `${8 + ((n * 11) % 78)}%`,
      top: -18 + ((n * 7) % 46),
      size: 44 + ((n * 13) % 58),
    };
  });
}

/**
 * The banner's colour bands, discs, watermark and scrim. Split out and memoised
 * because the editor re-renders on every keystroke in the title, and this is
 * twelve bands, three discs and an SVG icon that only change with the project.
 * `project` is the same object across those renders (it is found in a memoised
 * list), so the memo holds.
 */
const CoverArt = React.memo(function CoverArt({
  project,
}: {
  project: Project | null;
}) {
  const base = project?.color ?? NO_PROJECT_COLOR;
  const styles = useStyles();
  const bands = coverBands(base);
  const blobs = coverBlobs(project?.id ?? null);
  return (
    <>
      {/* Faux gradient */}
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <View style={styles.coverBandRow}>
          {bands.map((c, i) => (
            <View key={i} style={[styles.coverBand, { backgroundColor: c }]} />
          ))}
        </View>
      </View>
      {/* Texture */}
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        {blobs.map((b, i) => (
          <View
            key={i}
            style={[
              styles.coverBlob,
              {
                left: b.left as never,
                top: b.top,
                width: b.size,
                height: b.size,
                borderRadius: b.size / 2,
              },
            ]}
          />
        ))}
      </View>
      {/* Emoji watermark. It bleeds off the *right* edge only — cropping its
          top as well left a half-drawn glyph that reads as a clipping bug
          rather than as a watermark. */}
      {project?.icon ? (
        <View style={styles.coverMark} pointerEvents="none">
          {/* A drawn icon has no colours of its own, so on the cover it takes
              white — the same treatment the pill beside it gets. The cover is
              the project's colour in both schemes, so this stays white. */}
          <ProjectIcon icon={project.icon} size={62} color="#ffffff" />
        </View>
      ) : null}
      {/* Darkens the bottom so the white project pill holds its contrast over
          a pale project colour — amber and lime are the ones that would
          otherwise wash out. */}
      <View style={styles.coverScrim} pointerEvents="none" />
    </>
  );
});

function TaskCover({
  project,
  priority,
  onPressProject,
  onPressPriority,
  children,
}: {
  project: Project | null;
  priority: TaskPriority;
  onPressProject: () => void;
  onPressPriority: () => void;
  /** The save dot, undo and menu, laid over the banner's top row. */
  children: React.ReactNode;
}) {
  const styles = useStyles();
  // Urgent and High wear their own colour; Medium and Low wear the pill the
  // project name wears, with the rank's colour as a dot. Those two sit on the
  // project's colour, which can be anything — a solid slate or grey chip
  // vanishes into half the palette.
  const loudPriority = priority === "p1" || priority === "p2";
  // The priority colours here are drawn raw, not lifted: they sit on the
  // cover, which is the project's colour in both schemes.

  return (
    <View style={styles.cover}>
      <CoverArt project={project} />

      <View style={styles.coverTopRow}>{children}</View>

      <View style={styles.coverBottomRow}>
        <Pressable
          onPress={onPressProject}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={
            project ? `Project: ${project.name}` : "Set project"
          }
          style={styles.coverPill}
        >
          <View
            style={[
              styles.coverPillDot,
              !project && styles.coverPillDotNone,
            ]}
          />
          <Text style={styles.coverPillText} numberOfLines={1}>
            {project ? project.name : "No project"}
          </Text>
        </Pressable>
        {/* The rank, named, at every level — not only the loud two. Showing it
            by exception left a Medium or Low task saying nothing about its
            priority anywhere on the cover, so the rank read as absent rather
            than as low; and this is the *control*, so hiding it hid the way to
            change one. It replaces the Priority field that used to sit in the
            body: a name on the cover plus a second named control below it is
            the duplication the marks were removed for. */}
        <Pressable
          onPress={onPressPriority}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={`Priority: ${PRIORITY_CONFIG[priority].label}`}
          style={[
            styles.coverPriWord,
            loudPriority
              ? { backgroundColor: PRIORITY_COLORS[priority] }
              : styles.coverPriWordQuiet,
          ]}
        >
          {loudPriority ? null : (
            <View
              style={[
                styles.coverPriWordDot,
                { backgroundColor: PRIORITY_COLORS[priority] },
              ]}
            />
          )}
          <Text style={styles.coverPriWordText}>
            {PRIORITY_CONFIG[priority].label} priority
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * A labelled property control: the shape Priority and Estimate take in the
 * body, matching the Status field below them.
 *
 * They spent a release as marks on the banner — a 4px stripe and a
 * six-segment rail — on the theory that a signal at the top plus a control
 * further down is worse than either alone. The theory holds; the marks were
 * the wrong half to keep. Neither carried a name or looked pressable, so the
 * rail read as a progress bar and the stripe as a divider, and the two fields
 * the app asks about most became unreachable without knowing where to poke.
 * The banner keeps what colour is genuinely good at — project identity — and
 * these say what they are.
 */
function MetaFieldImpl({
  label,
  value,
  dotColor,
  muted,
  onPress,
}: {
  label: string;
  value: string;
  dotColor: string;
  /** Nothing set: the value greys back to the weight of a placeholder. */
  muted?: boolean;
  onPress: () => void;
}) {
  const styles = useStyles();
  return (
    <View style={styles.metaField}>
      <Text style={styles.sectionLabel}>{label}</Text>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value}`}
        style={styles.projectField}
      >
        <View style={[styles.projectFieldDot, { backgroundColor: dotColor }]} />
        <Text
          style={[styles.projectFieldText, muted && styles.metaFieldValueMuted]}
          numberOfLines={1}
        >
          {value}
        </Text>
        <Text style={styles.projectFieldChevron}>▾</Text>
      </Pressable>
    </View>
  );
}

/**
 * Memoised against the per-keystroke re-render of the editor. Its props are
 * strings plus an `onPress` the editor keeps stable.
 */
const MetaField = React.memo(MetaFieldImpl);

// ── Mobile bottom-sheet pickers ─────────────────────────

interface PickerSheetProps {
  visible: boolean;
  title: string;
  options: { key: string; code: string; label: string }[];
  selectedKey: string;
  onSelect: (key: string) => void;
  onClose: () => void;
  accentByKey?: (key: string) => string;
  /** Optional content rendered between the title and the option rows. */
  header?: React.ReactNode;
  /** The sheet has fully gone. See `BottomSheet`'s `onClosed`. */
  onClosed?: () => void;
}

// Always mounted by its callers: the sheet slides away before its rows
// unmount, and `PickerBody` does not render at all while the sheet is closed,
// so a closed picker costs one element per editor render and no host views.
export function PickerSheet({
  visible,
  onClose,
  onClosed,
  ...body
}: PickerSheetProps) {
  const styles = useStyles();
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      onClosed={onClosed}
      style={styles.pickerSheet}
    >
      <PickerBody {...body} />
    </BottomSheet>
  );
}

function PickerBody({
  title,
  options,
  selectedKey,
  onSelect,
  accentByKey,
  header,
}: Omit<PickerSheetProps, "visible" | "onClose" | "onClosed">) {
  const styles = useStyles();
  const c = useColors();
  return (
    <>
      <Text style={styles.pickerTitle}>{title}</Text>
      {header}
      {options.map((opt) => {
        const selected = opt.key === selectedKey;
        return (
          <Pressable
            key={opt.key}
            onPress={() => onSelect(opt.key)}
            style={[styles.pickerRow, selected && styles.pickerRowSelected]}
          >
            <View
              style={[
                styles.pickerDot,
                {
                  // Callers lift a chosen colour (a priority's) themselves.
                  backgroundColor: accentByKey?.(opt.key) ?? c.accent,
                },
              ]}
            />
            {opt.code ? (
              <Text style={styles.pickerCode}>{opt.code}</Text>
            ) : null}
            <Text style={styles.pickerLabel}>{opt.label}</Text>
            {selected && <Text style={styles.pickerCheck}>✓</Text>}
          </Pressable>
        );
      })}
    </>
  );
}

/**
 * Copy and colour per save phase. `pending` and `saving` deliberately read the
 * same: the user doesn't care whether the request has left yet, only that the
 * edit is in hand and not on the server. Rendering them identically also means
 * the debounce elapsing doesn't cause a second, meaningless flicker.
 */
const SAVE_STATUS_COPY: Record<
  SaveStatus,
  { label: string; tone: "textFaint" | "star" | "success" | "danger" }
> = {
  idle: { label: "Auto-saves", tone: "textFaint" },
  pending: { label: "Saving…", tone: "star" },
  saving: { label: "Saving…", tone: "star" },
  saved: { label: "Saved", tone: "success" },
  error: { label: "Save failed", tone: "danger" },
};

function SaveStatusDot({
  status,
  onCover,
}: {
  status: SaveStatus;
  /** Sitting on the project banner: the tones have to read against a colour
   *  rather than white, so the dot goes white and the caption near-white. */
  onCover?: boolean;
}) {
  const styles = useStyles();
  const c = useColors();
  const { label, tone } = SAVE_STATUS_COPY[status];
  // White on the cover in both schemes: the cover is the project's colour.
  const color = onCover ? "#fff" : c[tone];
  const inFlight = status === "pending" || status === "saving";

  // Pulse while there's unsaved work. The colour change alone is a single
  // frame's worth of signal at the edge of the user's vision; movement is what
  // actually gets noticed, and it stops the moment the edit is safe.
  const pulse = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!inFlight) {
      pulse.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.3,
          duration: 450,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 1,
          duration: 450,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [inFlight, pulse]);

  return (
    <View
      style={styles.statusRow}
      accessibilityLiveRegion="polite"
      accessibilityLabel={label}
    >
      <Animated.View
        style={[styles.statusDot, { backgroundColor: color, opacity: pulse }]}
      />
      <Text
        style={[
          styles.statusText,
          { color },
          onCover && styles.statusTextOnCover,
        ]}
      >
        {label}
      </Text>
    </View>
  );
}

// A single day tile, shared between the compact week strip and the full-month
// grid. `dense` shrinks it (square, no "today/selected" caption, fewer dots) so
// six rows of a month fit without a huge sheet. `outside` dims spill-over days
// from the adjacent months in the month grid.
function DayCell({
  date,
  weekday,
  outside = false,
  scheduledDate,
  todayStr,
  inSpan = false,
  busyByDate,
  onPickDate,
  dense = false,
}: {
  date: string;
  weekday: number;
  outside?: boolean;
  scheduledDate: string | null;
  todayStr: string;
  /** Between today and the task's date — the tinted runway. */
  inSpan?: boolean;
  busyByDate: Map<string, DayBusyness>;
  onPickDate: (date: string) => void;
  dense?: boolean;
}) {
  const styles = useStyles();
  const c = useColors();
  const lift = useLift();
  const isWeekend = weekday === 0 || weekday === 6;
  const isPast = date < todayStr;
  const isToday = date === todayStr;
  const isActive = scheduledDate === date;
  const numLabel = parseInt(date.split("-")[2], 10);
  const dots = (busyByDate.get(date)?.items ?? []).slice(0, dense ? 4 : 8);

  // The indigo washes below are translucent indigo-500 over the sheet. They
  // read as a tint on both the light and the dark sheet, so they stay literal.
  let bg = c.surfaceMuted;
  let borderColor: string = "transparent";
  if (isWeekend) bg = "rgba(99,102,241,0.035)";
  // Weekends already carry a 0.035 indigo wash, so the runway needs real
  // separation from it to read as a span rather than as another weekend.
  if (inSpan) bg = "rgba(99,102,241,0.13)";
  if (isToday) {
    // Today used to be a plain white cell — quieter than every neighbour.
    // It anchors the span now, so it gets its own outline.
    bg = "rgba(99,102,241,0.10)";
    // indigo-400: between `accentBorder` and `accent` in both schemes, which
    // is the weight this outline needs. No token sits there.
    borderColor = "#818cf8";
  }
  if (isActive) {
    bg = c.accentSoft;
    borderColor = c.accent;
  }
  if (isPast) bg = c.surfaceMuted;

  return (
    <Pressable
      disabled={isPast}
      onPress={() => onPickDate(date)}
      style={[
        styles.cell,
        dense && styles.cellDense,
        { backgroundColor: bg, borderColor },
        isPast && { opacity: 0.3 },
        outside && !isActive && { opacity: 0.45 },
      ]}
    >
      {isToday && <View style={styles.todayDot} />}
      <Text style={[styles.cellNum, isActive && { color: c.accentText }]}>
        {numLabel}
      </Text>
      {!dense && (isToday || isActive) && (
        <Text style={[styles.cellSub, isActive && { color: c.accent }]}>
          {isActive ? "selected" : "today"}
        </Text>
      )}
      <View style={[styles.dotsRow, dense && styles.dotsRowDense]}>
        {dots.map((item) => {
          const w = dotWidth(item.duration_minutes);
          if (item.type === "event") {
            return (
              <View key={item.id} style={[styles.dotEvent, { width: w }]} />
            );
          }
          const color = lift(PRIORITY_COLORS[item.priority ?? "p3"]);
          return (
            <View
              key={item.id}
              style={[styles.dot, { width: w, backgroundColor: color }]}
            />
          );
        })}
      </View>
    </Pressable>
  );
}

/** Column gap inside a week row — must match `styles.calWeekRow.gap`. */
const CAL_ROW_GAP = 3;

/** One week row's window onto the span, in that row's coordinate space. */
type WaveRun = {
  rowIndex: number;
  left: number;
  width: number;
  /** Distance from the span's start to this run's start, along the span. */
  offset: number;
};

type SpanWave = {
  runs: WaveRun[];
  totalWidth: number;
  bandWidth: number;
  durationMs: number;
};

/**
 * Lay the span out across the visible week rows.
 *
 * `spanSeq` is today plus the days between, in order; the selected day is left
 * out because its solid indigo fill would swallow the band anyway. Rows are in
 * date order, so each row contributes one contiguous run, and the runs laid end
 * to end form a single continuous space for the band to cross exactly once.
 */
function computeSpanWave(
  rows: { date: string }[][],
  spanSeq: string[],
  rowWidth: number
): SpanWave | null {
  if (spanSeq.length === 0 || rowWidth <= 0) return null;
  const inSpan = new Set(spanSeq);
  const cellW = (rowWidth - CAL_ROW_GAP * 6) / 7;
  const step = cellW + CAL_ROW_GAP;

  const runs: WaveRun[] = [];
  let offset = 0;
  rows.forEach((row, rowIndex) => {
    const cols = row
      .map((c, i) => (inSpan.has(c.date) ? i : -1))
      .filter((i) => i >= 0);
    if (cols.length === 0) return;
    const c0 = cols[0];
    const c1 = cols[cols.length - 1];
    const width = (c1 - c0) * step + cellW;
    runs.push({ rowIndex, left: c0 * step, width, offset });
    offset += width;
  });

  if (runs.length === 0 || offset < 24) return null;
  // A band roughly a day and a half wide reads as a soft swell rather than a
  // lit-up cell; clamped so very long spans don't wash the whole grid.
  const bandWidth = Math.min(Math.max(cellW * 1.6, 40), 170);
  // Constant travel speed, so a longer span takes proportionally longer
  // instead of the band accelerating across it.
  const durationMs = Math.min(
    Math.max((offset + bandWidth) * 7.5, 2200),
    7000
  );
  return { runs, totalWidth: offset, bandWidth, durationMs };
}

// Alpha profile across the band: 0 at both edges, peak in the middle. React
// Native has no gradient without `expo-linear-gradient`, which is a native
// module — adding one would cost an EAS rebuild and break the OTA path for a
// decoration. At this width the stepped strips are indistinguishable from a
// real gradient, especially in motion.
const WAVE_STRIPS = Array.from({ length: 16 }, (_, i) => {
  const t = i / 15;
  return Math.sin(Math.PI * t) * 0.2;
});

/**
 * One row's window onto the travelling band. Every row shares the caller's
 * single `progress` value, so the runs are in exact lockstep and the band
 * appears to pass through row one, then row two, as one unbroken sweep.
 */
function SpanWaveRun({
  run,
  wave,
  rowHeight,
  progress,
}: {
  run: WaveRun;
  wave: SpanWave;
  rowHeight: number;
  progress: Animated.Value;
}) {
  const styles = useStyles();
  const translateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, wave.totalWidth + wave.bandWidth],
  });
  return (
    <View
      pointerEvents="none"
      style={[
        styles.waveClip,
        { left: run.left, width: run.width, height: rowHeight },
      ]}
    >
      {/* Shifts this row's window into the span's shared coordinate space. */}
      <View style={{ position: "absolute", left: -run.offset, top: 0, bottom: 0, width: wave.totalWidth }}>
        <Animated.View
          style={[
            styles.waveBand,
            {
              left: -wave.bandWidth,
              width: wave.bandWidth,
              transform: [{ translateX }],
            },
          ]}
        >
          {/* Translucent indigo-500, which tints the light and the dark
              sheet alike, so it is not a theme token. */}
          {WAVE_STRIPS.map((alpha, i) => (
            <View
              key={i}
              style={{
                flex: 1,
                backgroundColor: `rgba(99,102,241,${alpha.toFixed(3)})`,
              }}
            />
          ))}
        </Animated.View>
      </View>
    </View>
  );
}

function ScheduleCalendarImpl({
  scheduledDate,
  scheduledTime,
  busyness,
  onPickDate,
  onChangeScheduledTime,
  onRangeChange,
  onFindTime,
}: {
  scheduledDate: string | null;
  /** Time of day for the chosen date. Omitted by callers that don't offer one
   *  (quick-add), which is also what hides the chip. */
  scheduledTime?: string | null;
  busyness: DayBusyness[];
  onPickDate: (date: string) => void;
  onChangeScheduledTime?: (t: string | null) => void;
  /**
   * Called with the [start, end] YYYY-MM-DD range the calendar wants busyness
   * for whenever the full-month view navigates to a new month. The parent can
   * lazily fetch + merge those days so dots appear for months beyond the
   * initial two-week window. Optional — callers that don't fetch busyness
   * (e.g. quick-add) can omit it.
   */
  onRangeChange?: (startDate: string, endDate: string) => void;
  /** Opens "Find a time". Omitted by quick-add, which hides the chip. */
  onFindTime?: () => void;
}) {
  const styles = useStyles();
  // View modes:
  //   "strip"  — the compact 1- or 2-week horizontal glance (default)
  //   "month"  — a full navigable month grid for reaching any date
  const [mode, setMode] = useState<"strip" | "month">("strip");
  // Near the weekend (Thu–Sat), default the strip to two weeks so the next
  // week is visible at a glance; otherwise start collapsed to one week.
  const [expanded, setExpanded] = useState(() => {
    const day = new Date().getDay(); // 0=Sun … 4=Thu, 5=Fri, 6=Sat
    return day >= 4 && day <= 6;
  });

  const today = useMemo(() => {
    const t = new Date();
    t.setHours(0, 0, 0, 0);
    return t;
  }, []);
  const weekStart = useMemo(() => startOfWeek(today), [today]);
  const todayStr = ymd(today);

  // The month shown in month mode. Seeded from the selected date (so opening
  // the picker lands on the month you already scheduled) or today.
  const [viewMonth, setViewMonth] = useState<Date>(() =>
    startOfMonth(scheduledDate ? new Date(scheduledDate + "T00:00:00") : today)
  );
  const atCurrentMonth = sameMonth(viewMonth, today);
  const monthLabel = useMemo(
    () =>
      viewMonth.toLocaleDateString(undefined, {
        month: "long",
        year: "numeric",
      }),
    [viewMonth]
  );

  const weekRows = useMemo(() => {
    const numWeeks = expanded ? 2 : 1;
    const out: { date: string; weekday: number }[][] = [];
    for (let w = 0; w < numWeeks; w++) {
      const row: { date: string; weekday: number }[] = [];
      for (let i = 0; i < 7; i++) {
        const d = new Date(weekStart);
        d.setDate(d.getDate() + w * 7 + i);
        row.push({ date: ymd(d), weekday: i });
      }
      out.push(row);
    }
    return out;
  }, [weekStart, expanded]);

  const monthRows = useMemo(() => monthGridRows(viewMonth), [viewMonth]);

  const busyByDate = useMemo(() => {
    const m = new Map<string, DayBusyness>();
    for (const d of busyness) m.set(d.date, d);
    return m;
  }, [busyness]);

  // The "runway": the days between now and when the task is scheduled. Only
  // forward spans have one — a task dated today or overdue has no distance to
  // show, and its own cell already carries the marker.
  const spanDates = useMemo(() => {
    if (!scheduledDate || scheduledDate <= todayStr) return new Set<string>();
    return new Set(datesBetweenLocalISO(todayStr, scheduledDate));
  }, [todayStr, scheduledDate]);
  // Today plus those days, in order — the path the wave travels.
  const spanSeq = useMemo(
    () => (spanDates.size > 0 ? [todayStr, ...spanDates] : []),
    [todayStr, spanDates]
  );

  // Rows are uniform, so one measurement places the wave on any of them. Cells
  // are `flex: 1`, so their edges follow from the row width.
  const [rowBox, setRowBox] = useState<{ w: number; h: number } | null>(null);
  const [monthRowBox, setMonthRowBox] = useState<{
    w: number;
    h: number;
  } | null>(null);

  const weekWave = useMemo(
    () => computeSpanWave(weekRows, spanSeq, rowBox?.w ?? 0),
    [weekRows, spanSeq, rowBox]
  );
  const monthWave = useMemo(
    () => computeSpanWave(monthRows, spanSeq, monthRowBox?.w ?? 0),
    [monthRows, spanSeq, monthRowBox]
  );

  // One shared driver for every run on screen, so rows never drift apart.
  const waveProgress = useRef(new Animated.Value(0)).current;
  const reduceMotion = useReduceMotion();

  const activeWave = mode === "month" ? monthWave : weekWave;
  const waveDuration = activeWave?.durationMs ?? 0;
  useEffect(() => {
    // The wave is ambient, never required: the static runway tint already
    // shows the span, so reduced motion simply drops the moving band.
    if (!waveDuration || reduceMotion) {
      waveProgress.setValue(0);
      return;
    }
    waveProgress.setValue(0);
    const loop = Animated.loop(
      Animated.timing(waveProgress, {
        toValue: 1,
        duration: waveDuration,
        easing: (t) => t, // linear: constant travel speed
        useNativeDriver: true,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [waveProgress, waveDuration, reduceMotion]);

  // When the month view is active, ask the parent to load busyness for the
  // visible grid (which spills a few days into the neighbouring months).
  useEffect(() => {
    if (mode !== "month" || !onRangeChange) return;
    const first = monthRows[0][0].date;
    const last = monthRows[monthRows.length - 1][6].date;
    onRangeChange(first, last);
  }, [mode, monthRows, onRangeChange]);

  const openMonth = () => {
    setViewMonth(
      startOfMonth(scheduledDate ? new Date(scheduledDate + "T00:00:00") : today)
    );
    setMode("month");
  };

  // One return for both modes, inside a config that skips entering animations
  // for whatever is on screen when the calendar first mounts. After that, a
  // switch between the strip and the month grid fades the new one in, the grid
  // crossfades from one month to the next, and the second week fades in when
  // "+ next week" adds it. Each used to swap in a single frame, and the
  // sections below the calendar jumped by the difference in height.
  const content =
    mode === "month" ? (
      // `skipExiting`: leaving month mode must not leave a fading copy of the
      // grid over the strip that replaces it.
      <LayoutAnimationConfig key="month" skipExiting>
      <Reanimated.View entering={BODY_FADE_IN}>
        <View style={styles.monthNav}>
          <Pressable
            onPress={() => setViewMonth((m) => addMonths(m, -1))}
            disabled={atCurrentMonth}
            hitSlop={10}
            style={[styles.monthNavBtn, atCurrentMonth && { opacity: 0.25 }]}
          >
            <Text style={styles.monthNavArrow}>‹</Text>
          </Pressable>
          <Pressable onPress={() => setViewMonth(startOfMonth(today))} hitSlop={8}>
            <Text style={styles.monthTitle}>{monthLabel}</Text>
          </Pressable>
          <Pressable
            onPress={() => setViewMonth((m) => addMonths(m, 1))}
            hitSlop={10}
            style={styles.monthNavBtn}
          >
            <Text style={styles.monthNavArrow}>›</Text>
          </Pressable>
        </View>

        <View style={styles.calHeader}>
          {WEEKDAYS.map((w, i) => (
            <Text
              key={i}
              style={[
                styles.colHead,
                (i === 0 || i === 6) && styles.colHeadWeekend,
              ]}
            >
              {w}
            </Text>
          ))}
        </View>
        {/* Keyed by month, so navigating replaces the grid rather than
            rewriting its digits in place: the old month fades out where it
            stood while the new one fades in over it. */}
        <Reanimated.View
          key={monthLabel}
          style={styles.calGrid}
          entering={BODY_FADE_IN}
          exiting={BODY_FADE_OUT}
        >
          {monthRows.map((week, wi) => {
            const run = monthWave?.runs.find((r) => r.rowIndex === wi);
            return (
            <View
              key={wi}
              style={styles.calWeekRow}
              onLayout={(e) => {
                const { width, height } = e.nativeEvent.layout;
                setMonthRowBox((prev) =>
                  prev && prev.w === width && prev.h === height
                    ? prev
                    : { w: width, h: height }
                );
              }}
            >
              {run && monthWave && monthRowBox && !reduceMotion ? (
                <SpanWaveRun
                  run={run}
                  wave={monthWave}
                  rowHeight={monthRowBox.h}
                  progress={waveProgress}
                />
              ) : null}
              {week.map((c) => (
                <DayCell
                  key={c.date}
                  date={c.date}
                  weekday={c.weekday}
                  outside={c.outside}
                  scheduledDate={scheduledDate}
                  todayStr={todayStr}
                  inSpan={spanDates.has(c.date)}
                  busyByDate={busyByDate}
                  onPickDate={onPickDate}
                  dense
                />
              ))}
            </View>
            );
          })}
        </Reanimated.View>

        {/* Moves with the grid between five- and six-week months. */}
        <Reanimated.View layout={BODY_LAYOUT} style={styles.altRow}>
          <Pressable onPress={() => setMode("strip")} style={styles.expandChip}>
            <Text style={styles.expandChipText}>⇡ Week view</Text>
          </Pressable>
        </Reanimated.View>
      </Reanimated.View>
      </LayoutAnimationConfig>
    ) : (
    <Reanimated.View key="strip" entering={BODY_FADE_IN}>
      {/* The strip fades in as a whole when it replaces the month grid, so its
          rows skip their own entering animation on that mount. Only the second
          week, added later by "+ next week", fades in on its own. */}
      <LayoutAnimationConfig skipEntering>
      <View style={styles.calHeader}>
        {WEEKDAYS.map((w, i) => (
          <Text
            key={i}
            style={[
              styles.colHead,
              (i === 0 || i === 6) && styles.colHeadWeekend,
            ]}
          >
            {w}
          </Text>
        ))}
      </View>
      <View style={styles.calGrid}>
        {weekRows.map((week, wi) => {
          const run = weekWave?.runs.find((r) => r.rowIndex === wi);
          return (
            <Reanimated.View
              key={wi}
              entering={BODY_FADE_IN}
              style={styles.calWeekRow}
              onLayout={(e) => {
                const { width, height } = e.nativeEvent.layout;
                setRowBox((prev) =>
                  prev && prev.w === width && prev.h === height
                    ? prev
                    : { w: width, h: height }
                );
              }}
            >
              {/* First child: the day cells paint over it, so the band glows
                  through their translucent fills instead of over the numbers. */}
              {run && weekWave && rowBox && !reduceMotion ? (
                <SpanWaveRun
                  run={run}
                  wave={weekWave}
                  rowHeight={rowBox.h}
                  progress={waveProgress}
                />
              ) : null}
              {week.map((c) => (
                <DayCell
                  key={c.date}
                  date={c.date}
                  weekday={c.weekday}
                  scheduledDate={scheduledDate}
                  todayStr={todayStr}
                  inSpan={spanDates.has(c.date)}
                  busyByDate={busyByDate}
                  onPickDate={onPickDate}
                />
              ))}
            </Reanimated.View>
          );
        })}
      </View>

      <View style={styles.altRow}>
        {!expanded && (
          <Pressable
            onPress={() => setExpanded(true)}
            style={styles.expandChip}
          >
            <Text style={styles.expandChipText}>+ next week ⇣</Text>
          </Pressable>
        )}
        <Pressable onPress={openMonth} style={styles.monthChip}>
          <Text style={styles.monthChipText}>📅 Full calendar</Text>
        </Pressable>
        {/* Picks a day and a time together, so it sits with the controls
            that pick each of them on their own. */}
        {onFindTime ? (
          <Pressable
            onPress={onFindTime}
            style={styles.monthChip}
            accessibilityRole="button"
            accessibilityLabel="Find a time"
          >
            <Text style={styles.monthChipText}>✨ Find a time</Text>
          </Pressable>
        ) : null}
        {/* A time of day is only meaningful once there's a day to hang it off,
            so it appears with the date rather than standing empty — and here,
            beside the two ways of reaching further out, rather than under a
            caption of its own.
            A "Next week" chip used to sit in this row. It was the one entry
            that duplicated the grid above: the same date is a cell in it, one
            tap away either way. */}
        {scheduledDate && onChangeScheduledTime ? (
          <ScheduledTimeField
            value={scheduledTime ?? null}
            onChange={onChangeScheduledTime}
          />
        ) : null}
      </View>
      </LayoutAnimationConfig>
    </Reanimated.View>
    );

  return <LayoutAnimationConfig skipEntering>{content}</LayoutAnimationConfig>;
}

/**
 * Memoised because it is the most expensive thing in the sheet — up to six
 * rows of day tiles, each with its own busyness dots, plus the span-wave
 * layout — and because the editor re-renders on *every keystroke* in the
 * title. Its four props are all stable across those renders (`busyness` is
 * memoised, `onPickDate` and `onRangeChange` are `useCallback`ed), so this
 * takes the calendar out of the typing path entirely.
 */
export const ScheduleCalendar = React.memo(ScheduleCalendarImpl);

// Every half hour across the day, as "HH:MM". Pure JS (no native datetime
// picker — that would force a dev-client rebuild); mirrors the web
// ScheduledTimeField's scrollable slot list.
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

const TIME_SLOT_ROW_H = 42;
const TIME_LIST_H = TIME_SLOT_ROW_H * 6;

// Time-of-day for the scheduled_date "do date". Only rendered once a day is picked
// (the caller gates on scheduledDate). A tappable field that opens a bottom sheet
// with a vertical scroll of half-hour slots, centered on the current value
// (or the hour nearest now) — like a normal time picker, not a chip strip.
export function ScheduledTimeField({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (t: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const styles = useStyles();

  return (
    // A chip in the row under the calendar, sized like the ones beside it. It
    // was a labelled field on a line of its own — a caption saying "TIME" over
    // a control that already says "Add time", for a field most tasks never
    // set.
    <View style={styles.timeFieldRow}>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={
          value ? `Time: ${formatTimeOfDay(value)}` : "Add a time"
        }
        style={[styles.timeField, !!value && styles.timeFieldActive]}
      >
        <Text style={styles.timeFieldIcon}>🕐</Text>
        <Text
          style={[styles.timeFieldText, !value && styles.timeFieldTextMuted]}
          numberOfLines={1}
        >
          {value ? formatTimeOfDay(value) : "Add time"}
        </Text>
      </Pressable>
      {value ? (
        <Pressable
          onPress={() => onChange(null)}
          hitSlop={8}
          accessibilityLabel="Clear time"
          style={styles.timeClearBtn}
        >
          <Text style={styles.timeClearBtnText}>×</Text>
        </Pressable>
      ) : null}

      <BottomSheet
        visible={open}
        onClose={() => setOpen(false)}
        style={styles.pickerSheet}
      >
        <TimeSheetBody
          value={value}
          onChange={onChange}
          onDone={() => setOpen(false)}
        />
      </BottomSheet>
    </View>
  );
}

/**
 * The time sheet's content: half-hour slots, centred on the current value or
 * the hour nearest now. Its own component so the 48 rows are built only while
 * the sheet is open.
 */
function TimeSheetBody({
  value,
  onChange,
  onDone,
}: {
  value: string | null;
  onChange: (t: string | null) => void;
  onDone: () => void;
}) {
  const styles = useStyles();
  const anchorSlot =
    value && TIME_SLOTS.includes(value) ? value : nearestHourSlot(new Date());
  const anchorIdx = TIME_SLOTS.indexOf(anchorSlot);

  // The list opens already centred on the anchor row. It used to scroll there
  // from `onContentSizeChange`, which runs after the first layout, so the list
  // drew 12 AM for a frame before jumping to the anchor. Memoised because a
  // changed `contentOffset` scrolls the list again.
  const anchorOffset = useMemo(
    () => ({
      x: 0,
      y: Math.max(
        0,
        anchorIdx * TIME_SLOT_ROW_H - TIME_LIST_H / 2 + TIME_SLOT_ROW_H / 2
      ),
    }),
    [anchorIdx]
  );

  return (
    <>
      <Text style={styles.pickerTitle}>Time</Text>
      <View style={{ height: TIME_LIST_H }}>
        <ScrollView
          contentOffset={anchorOffset}
          showsVerticalScrollIndicator
        >
          {TIME_SLOTS.map((slot) => {
            const selected = value === slot;
            const isAnchor = slot === anchorSlot;
            return (
              <Pressable
                key={slot}
                onPress={() => {
                  onChange(slot);
                  onDone();
                }}
                style={[
                  styles.timeSlotRow,
                  isAnchor && !selected && styles.timeSlotRowAnchor,
                  selected && styles.timeSlotRowSelected,
                ]}
              >
                <Text
                  style={[
                    styles.timeSlotText,
                    selected && styles.timeSlotTextSelected,
                  ]}
                >
                  {formatTimeOfDay(slot)}
                </Text>
                {isAnchor && !selected ? (
                  <Text style={styles.timeSlotNow}>NOW</Text>
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
      {value ? (
        <Pressable
          onPress={() => {
            onChange(null);
            onDone();
          }}
          style={styles.timeSheetClear}
        >
          <Text style={styles.timeSheetClearText}>× Clear time</Text>
        </Pressable>
      ) : null}
    </>
  );
}

function TagRowImpl({
  tags,
  onAdd,
  onRemove,
}: {
  tags: string[];
  onAdd: (tag: string) => void;
  onRemove: (tag: string) => void;
}) {
  const styles = useStyles();
  const c = useColors();
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<TextInput | null>(null);

  useEffect(() => {
    if (adding) inputRef.current?.focus();
  }, [adding]);

  const submit = () => {
    const trimmed = draft.trim().replace(/^#/, "");
    if (trimmed) onAdd(trimmed);
    setDraft("");
  };

  return (
    <View style={styles.tagRow}>
      {tags.map((tag) => (
        <View key={tag} style={styles.tagChip}>
          <Text style={styles.tagChipLabel}>#{tag}</Text>
          <Pressable
            onPress={() => onRemove(tag)}
            hitSlop={6}
            accessibilityLabel={`Remove tag ${tag}`}
            style={styles.tagChipRemove}
          >
            <Text style={styles.tagChipRemoveText}>×</Text>
          </Pressable>
        </View>
      ))}
      {adding ? (
        <View style={[styles.tagChip, styles.tagChipEditing]}>
          <Text style={styles.tagChipLabel}>#</Text>
          <TextInput
            ref={inputRef}
            value={draft}
            onChangeText={(v) => setDraft(v.replace(/[^\w]/g, ""))}
            onSubmitEditing={() => {
              submit();
              if (!draft.trim()) setAdding(false);
            }}
            blurOnSubmit={false}
            onBlur={() => {
              if (draft.trim()) submit();
              setAdding(false);
            }}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="tag"
            // Light keeps indigo-300 on the indigo chip. No dark token is a
            // pale accent that still reads on `accentSoft`, so dark uses the
            // ordinary placeholder grey.
            placeholderTextColor={c.scheme === "dark" ? c.textFaint : "#a5b4fc"}
            style={styles.tagChipInput}
          />
        </View>
      ) : (
        <Pressable onPress={() => setAdding(true)} style={styles.tagAddChip}>
          <Text style={styles.tagAddChipText}>+ tag</Text>
        </Pressable>
      )}
    </View>
  );
}

/**
 * Memoised because the editor re-renders on every keystroke in the title, and
 * this row holds a chip per tag. `tags` is the same array until a tag changes,
 * and the editor keeps `onAdd` and `onRemove` stable until then too.
 */
export const TagRow = React.memo(TagRowImpl);

// ── Recurrence ──────────────────────────────────────────

// The presets and their labels now live in @do-done/shared, so the row's
// subline and this picker can never disagree about what "FREQ=DAILY" is called.
// Re-exported here because callers already import it from this module.
export { recurrenceShortLabel };


/**
 * Notes, with URLs rendered as tappable links.
 *
 * A `TextInput` can only ever hold dead text, so notes — the field a URL is
 * most likely to be pasted into — swap between a linkified read view and the
 * editor: tap the notes to edit, blur to go back to links. Empty notes go
 * straight to the input so the "add notes" affordance still takes one tap, and
 * focusing that input sets `editing` so it stays mounted once text arrives.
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
  const styles = useStyles();
  const c = useColors();
  const [editing, setEditing] = useState(false);
  const text = value ?? "";
  const remaining = TASK_DESCRIPTION_MAX_LENGTH - text.length;

  // Shown in both the read and edit views: notes that didn't save are worth
  // saying so regardless of whether the box happens to be focused.
  const errorLine = error ? (
    <Text style={styles.notesError}>{error}</Text>
  ) : null;

  if (editing || text.length === 0) {
    return (
      <>
        <TextInput
          value={text}
          autoFocus={editing}
          // The cap is why this is here: without it the input happily accepts
          // notes the `tasks_description_check` constraint rejects, and the
          // rejected description then rides along in every later autosave patch
          // — so the task stops saving *at all*, not just its notes.
          maxLength={TASK_DESCRIPTION_MAX_LENGTH}
          onChangeText={(v) => onChange(v.length === 0 ? null : v)}
          // Empty notes render this input without `editing` set. Without this,
          // the first letter typed makes the notes non-empty, the read view
          // replaces the input, and the keyboard closes after one character.
          onFocus={() => setEditing(true)}
          onBlur={() => setEditing(false)}
          placeholder="Tap to add notes…"
          placeholderTextColor={c.textFaint}
          multiline
          style={[styles.notesInput, error ? styles.notesInputError : null]}
        />
        {/* Silent until the limit is actually in sight — a counter on an empty
            box is noise. */}
        {remaining <= NOTES_COUNTER_THRESHOLD ? (
          <Text
            style={[
              styles.notesCounter,
              remaining <= 0 && styles.notesCounterFull,
            ]}
          >
            {/* `<= 0`, not `=== 0`: `maxLength` bounds typing and pasting but
                doesn't truncate a value set from props, so a row stored before
                the limit tightened would otherwise count down past zero into
                negative numbers. */}
            {remaining <= 0
              ? "Notes are full"
              : `${remaining.toLocaleString()} characters left`}
          </Text>
        ) : null}
        {errorLine}
      </>
    );
  }

  return (
    <>
      {/* A tap that lands on a link opens it (the link's own onPress takes the
          tap); anywhere else in the box switches to the editor. */}
      <Pressable
        onPress={() => setEditing(true)}
        style={[styles.notesBox, error ? styles.notesInputError : null]}
      >
        <LinkifiedText text={text} style={styles.notesText} />
      </Pressable>
      {errorLine}
    </>
  );
}

/**
 * `NotesField` behind a memo, for the same per-keystroke reason as `TagRow`.
 * The read view's `LinkifiedText` re-parses every URL in the notes when it
 * renders, so typing in the title used to re-parse the notes on each letter.
 */
const MemoNotesField = React.memo(NotesField);

function RepeatRow({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (rule: string | null) => void;
}) {
  const styles = useStyles();
  return (
    <View style={styles.repeatRow}>
      {RECURRENCE_PRESETS.map((p) => {
        const active = (value ?? null) === p.rule;
        return (
          <Pressable
            key={p.label}
            onPress={() => onChange(p.rule)}
            style={[styles.repeatChip, active && styles.repeatChipActive]}
          >
            <Text
              style={[
                styles.repeatChipText,
                active && styles.repeatChipTextActive,
              ]}
            >
              {p.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

// ── Status ──────────────────────────────────────────────

export const STATUS_PICKER_OPTIONS: { key: string; code: string; label: string }[] =
  STATUS_ORDER.map((s) => ({
    key: s,
    code: "",
    label: STATUS_CONFIG[s].label,
  }));

// ── Subtasks ────────────────────────────────────────────

function SubtaskRow({
  task,
  onToggle,
  onOpen,
  onDelete,
}: {
  task: Task;
  onToggle: () => void;
  /** Open this subtask in the sheet (drill down into its own editor). */
  onOpen: () => void;
  onDelete: () => void;
}) {
  const styles = useStyles();
  const done = task.status === "done" || task.status === "cancelled";
  return (
    <View style={styles.subtaskRow}>
      <Pressable
        onPress={onToggle}
        hitSlop={8}
        accessibilityLabel={done ? "Mark not done" : "Mark done"}
        style={[styles.subtaskCheck, done && styles.subtaskCheckDone]}
      >
        {done ? <Text style={styles.subtaskCheckMark}>✓</Text> : null}
      </Pressable>
      {/* Tapping the title drills into the subtask's own editor. */}
      <Pressable
        onPress={onOpen}
        style={styles.subtaskTitleBtn}
        accessibilityLabel={`Open ${task.title}`}
      >
        <LinkifiedText
          text={task.title}
          numberOfLines={1}
          style={[styles.subtaskTitle, done && styles.subtaskTitleDone]}
        />
      </Pressable>
      <Pressable
        onPress={onOpen}
        hitSlop={8}
        accessibilityLabel={`Open ${task.title}`}
        style={styles.subtaskDelete}
      >
        <Text style={styles.subtaskChevron}>›</Text>
      </Pressable>
      <Pressable
        onPress={onDelete}
        hitSlop={8}
        accessibilityLabel={`Delete ${task.title}`}
        style={styles.subtaskDelete}
      >
        <Text style={styles.subtaskDeleteText}>×</Text>
      </Pressable>
    </View>
  );
}

/**
 * Takes the parent's id and depth rather than the parent `Task`.
 *
 * The editor holds a fresh task object after every keystroke, so a `Task` prop
 * would defeat the memo below on exactly the renders it exists to skip — while
 * the only two things this section reads off the parent never change while it
 * is open.
 */
function SubtasksSectionImpl({
  parentId,
  parentDepth,
  tasksApi,
  onOpenSubtask,
}: {
  parentId: string;
  parentDepth: number;
  tasksApi: TasksApi;
  /** Drill the sheet into a subtask's own editor. */
  onOpenSubtask: (task: Task) => void;
}) {
  const styles = useStyles();
  const c = useColors();
  // Seeded from the rows the lists have already cached, so a task's subtasks
  // are on screen in the first frame instead of arriving with the fetch and
  // pushing Notes down. The seed can be short (a list caches only what its
  // view shows), so the fetch below still runs and fills in the rest, and the
  // rows it adds glide in rather than jump.
  const [subtasks, setSubtasks] = useState<Task[]>(() =>
    cachedSubtasks(parentId)
  );
  const [loaded, setLoaded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  // The draft as of the last keystroke, read by the submit handlers. State
  // alone is not enough: Return and the blur that follows it can both run
  // before a re-render, and both would read the same un-cleared closure.
  const draftRef = useRef("");
  const setDraftText = useCallback((next: string) => {
    draftRef.current = next;
    setDraft(next);
  }, []);
  // Creates run one after another, so subtasks typed quickly land in the
  // order they were typed rather than the order their responses arrive.
  const addChain = useRef<Promise<void>>(Promise.resolve());
  // Why the last subtask write failed, said inside the section. A toast would
  // not do: the undo toast is drawn by the app root, under the editor's own
  // window, so it cannot be seen while the editor is open.
  const [writeError, setWriteError] = useState<string | null>(null);
  const toast = useUndoToast();
  // False once the sheet has closed. A failure that lands after that cannot be
  // shown in the section, so it goes to the root toast, which is visible again.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const reportError = useCallback(
    (message: string) => {
      if (!mountedRef.current) {
        toast.show({ message });
        return;
      }
      setWriteError(message);
      // `accessibilityLiveRegion` on the line below is Android-only.
      if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(message);
    },
    [toast]
  );
  // The list as of the last local change, mirrored so two taps that land
  // before a re-render each read the row the previous tap left.
  const subtasksRef = useRef<Task[]>(subtasks);
  const updateSubtasks = useCallback((fn: (prev: Task[]) => Task[]) => {
    subtasksRef.current = fn(subtasksRef.current);
    setSubtasks(subtasksRef.current);
  }, []);
  // The latest tick per subtask id. Only the latest tap's failure reverts the
  // row: an earlier tap's failure is already superseded by what was tapped next.
  const tickSeq = useRef(new Map<string, number>());
  const inputRef = useRef<TextInput | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data, error } = await tasksApi.listSubtasks(parentId);
      if (cancelled) return;
      // A failed read returns `[]`. Keep the cached rows rather than fading
      // them out, which would read as the subtasks being deleted.
      if (!error) updateSubtasks(() => data);
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [parentId, tasksApi]);

  useEffect(() => {
    if (adding) inputRef.current?.focus();
  }, [adding]);

  // DB trigger enforces depth ≤ 2, so depth 2 tasks can't have children.
  const canAdd = parentDepth < 2;

  const handleAdd = () => {
    const title = draftRef.current.trim();
    if (!title) {
      setAdding(false);
      return;
    }
    // Cleared before the create goes out, not after it returns. Anything
    // typed during the round trip is the next subtask, and clearing after the
    // await wiped it. Clearing first is also the double-submit guard: a second
    // Return, or the blur after one, now finds an empty draft.
    setDraftText("");
    setWriteError(null);
    // Keep the input open for rapid entry.
    addChain.current = addChain.current.then(async () => {
      let created: Task | null = null;
      try {
        const { data, error } = await tasksApi.create({
          title,
          parent_task_id: parentId,
        });
        if (!error) created = data;
      } catch {
        // Reported below, the same as an error result.
      }
      if (created) {
        const row = created;
        updateSubtasks((prev) => appendSubtask(prev, row));
        invalidateTasks();
        return;
      }
      // If an earlier failed title is already back in the field, this one is
      // named in the error line only.
      if (mountedRef.current) {
        setDraftText(draftAfterFailedAdd(draftRef.current, title));
      }
      reportError(`Couldn't add “${title}”`);
    });
  };

  // Optimistic: the ring fills on the tap, and the write follows. A failed
  // write puts the row back and says so. `toggleComplete` is the same door the
  // list rows use, so the row behind the sheet and every cached list move with
  // this one, and its per-id chain orders quick re-taps.
  const handleToggle = (id: string) => {
    const before = subtasksRef.current.find((t) => t.id === id);
    if (!before) return;
    const status = nextSubtaskStatus(before);
    const seq = (tickSeq.current.get(id) ?? 0) + 1;
    tickSeq.current.set(id, seq);
    if (status === "done") hapticSuccess();
    else hapticLight();
    setWriteError(null);
    updateSubtasks((prev) => applySubtaskStatus(prev, id, status));
    toggleComplete(id, status === "done").catch((e) => {
      console.error("Subtask toggle failed:", e);
      if (tickSeq.current.get(id) === seq) {
        updateSubtasks((prev) => revertSubtaskStatus(prev, before, status));
      }
      reportError(`Couldn't update “${before.title}”`);
    });
  };

  // Optimistic: the row goes on the tap. `deleteTask` drops it from every
  // cached list too, and puts the lists back if the write fails.
  const handleDelete = (id: string) => {
    const { removed, index } = removeSubtask(subtasksRef.current, id);
    if (!removed) return;
    hapticMedium();
    setWriteError(null);
    updateSubtasks((prev) => removeSubtask(prev, id).list);
    deleteTask(id).catch((e) => {
      console.error("Subtask delete failed:", e);
      updateSubtasks((prev) => reinsertSubtask(prev, removed, index));
      reportError(`Couldn't delete “${removed.title}”`);
    });
  };

  if (!canAdd && subtasks.length === 0 && loaded) return null;

  const doneCount = subtasks.filter((s) => s.status === "done").length;

  return (
    <View style={{ marginTop: 18 }}>
      <View style={styles.rowHead}>
        <Text style={styles.sectionLabel}>Subtasks</Text>
        {subtasks.length > 0 ? (
          <Text style={styles.sectionValue}>
            {doneCount}/{subtasks.length}
          </Text>
        ) : null}
      </View>
      <Reanimated.View layout={BODY_LAYOUT} style={styles.subtaskCard}>
        {/* Rows present when the section mounts skip their fade; rows the
            fetch or an add brings later fade in, and a deleted row fades out
            while the rows below it close the gap. */}
        <LayoutAnimationConfig skipEntering>
          {subtasks.map((st) => (
            <Reanimated.View
              key={st.id}
              layout={BODY_LAYOUT}
              entering={BODY_FADE_IN}
              exiting={BODY_FADE_OUT}
            >
              <SubtaskRow
                task={st}
                onToggle={() => handleToggle(st.id)}
                onOpen={() => onOpenSubtask(st)}
                onDelete={() => handleDelete(st.id)}
              />
            </Reanimated.View>
          ))}
        </LayoutAnimationConfig>
        {canAdd ? (
          adding ? (
            <View style={styles.subtaskRow}>
              <View style={[styles.subtaskCheck, styles.subtaskCheckGhost]} />
              <TextInput
                ref={inputRef}
                value={draft}
                onChangeText={setDraftText}
                onSubmitEditing={handleAdd}
                blurOnSubmit={false}
                onBlur={() => {
                  if (draftRef.current.trim()) handleAdd();
                  setAdding(false);
                }}
                placeholder="Subtask title…"
                placeholderTextColor={c.textFaint}
                style={styles.subtaskInput}
              />
            </View>
          ) : (
            <Pressable
              onPress={() => setAdding(true)}
              style={styles.subtaskAddRow}
            >
              <View style={[styles.subtaskCheck, styles.subtaskCheckGhost]}>
                <Text style={styles.subtaskAddPlus}>+</Text>
              </View>
              <Text style={styles.subtaskAddText}>Add subtask</Text>
            </Pressable>
          )
        ) : null}
      </Reanimated.View>
      {writeError ? (
        <Text style={styles.notesError} accessibilityLiveRegion="polite">
          {writeError}
        </Text>
      ) : null}
    </View>
  );
}

/** Holds its own list and fetch, so keep it out of the typing path too. */
const SubtasksSection = React.memo(SubtasksSectionImpl);

// ─── Main modal ─────────────────────────────────────────────

interface Props {
  task: Task | null;
  visible: boolean;
  onClose: () => void;
  /**
   * Best-effort post-close callback so call sites can reload their list
   * after edits. Optional. With autosave, this is purely a UI sync hook —
   * the data is already in Supabase by the time this fires.
   */
  onSaved?: () => void;
}

/**
 * The body's veto over the sheet's dismissal. `blocked` is read on both threads
 * (mirrored into a shared value for the drag worklet); `prompt` puts the
 * discard confirmation up and only ever runs on JS.
 */
type CloseGuard = { blocked: boolean; prompt: () => void };

/**
 * Reduce-motion, as a hook, because two surfaces here answer to it: the
 * calendar's ambient wave and — since the sheet's rise is a full-screen
 * translation, the largest single movement in the app — the sheet itself.
 */
function useReduceMotion(): boolean {
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then((on) => {
      if (alive) setReduceMotion(on);
    });
    const sub = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      setReduceMotion
    );
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return reduceMotion;
}

export default function TaskEditModalV2({
  task,
  visible,
  onClose,
  onSaved,
}: Props) {
  const styles = useStyles();
  // Keep the latest close handler in a ref so the once-created PanResponder
  // always calls the current one.
  //
  // The host's `onSaved` is not called here any more. It is handed to the body,
  // which calls it once the close has settled, after the last autosave has
  // landed (see `createEditorReconciler`). Called here, it ran before that
  // save was sent and refetched the row without it.
  const closeRef = useRef<() => void>(() => {});
  /** True from a real close until the next open; a drill leaves it false. */
  const closingRef = useRef(false);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  closeRef.current = () => {
    closingRef.current = true;
    onClose();
  };

  // Read live rather than at module scope: a rotation or an Android split
  // screen changes the sheet's height, and a slide measured against the
  // launch-time window either stops short of the bottom or overshoots it.
  const { height: windowH } = useWindowDimensions();
  const sheetH = Math.round(windowH * SHEET_HEIGHT_RATIO);

  const reduceMotion = useReduceMotion();
  // The open effect reads this through a ref rather than taking it as a
  // dependency: `isReduceMotionEnabled` resolves a tick or two after mount, so
  // as a dependency it would re-run the open — sliding the sheet up and then
  // snapping it, on the one device that asked for less movement.
  const reduceMotionRef = useRef(reduceMotion);
  reduceMotionRef.current = reduceMotion;

  /**
   * The sheet's position, in pixels below its resting place. Lives on the UI
   * thread: the gesture writes it from a worklet and both animated styles read
   * it there, so a drag never touches JS. That is the whole fix for the jank —
   * the sheet used to be a JS-driven `Animated.Value` (`useNativeDriver: false`,
   * forced by animating layout-adjacent props), which meant every frame of the
   * rise was a round trip competing with this modal's own mount: three network
   * calls, a month grid and six nested modals, all on the same thread, all
   * landing inside the 280ms the animation had to run in.
   */
  const translateY = useSharedValue(sheetH);

  /**
   * The same height, held where the worklets can read it.
   *
   * A `useRef` would not do: Reanimated copies a worklet's captured values into
   * the UI runtime, so `ref.current` read from a worklet is whatever it was
   * when that worklet was built — which for the memoised gesture below is the
   * first render, forever. A shared value is the one thing both threads see the
   * current version of.
   */
  const sheetHeight = useSharedValue(sheetH);
  useEffect(() => {
    sheetHeight.value = sheetH;
  }, [sheetH, sheetHeight]);

  /**
   * The body ScrollView's offset, and the bookkeeping the dismiss gesture needs
   * to decide whether a drag is the sheet's or the body's.
   *
   * All of it lives on the UI thread because the pan has to consult it
   * mid-gesture. The rule is the one every good sheet uses — the body owns the
   * drag until it has nothing left to scroll, and only then does the sheet take
   * over — but *how* the sheet stands down is the part that matters; see
   * `dismissPan` below.
   */
  const scrollOffset = useSharedValue(0);
  /** Where the finger went down, in screen coordinates. */
  const dragStartY = useSharedValue(0);
  /** True once the pan has actually activated, so it stops second-guessing. */
  const dragActive = useSharedValue(false);
  const scrollRef = useRef<React.ComponentRef<typeof Reanimated.ScrollView>>(null);

  // Which task is on screen. The editor can drill from the opened task into a
  // subtask, or climb back to a parent, all within the same sheet. Re-rooted in
  // the render phase (not an effect) so an in-place re-render never clobbers a
  // drill-down; `marker` is the (id, visible) pair we last rooted on.
  const [activeTask, setActiveTask] = useState<Task | null>(task);
  const marker = `${task?.id ?? "none"}:${visible}`;
  const [rootedMarker, setRootedMarker] = useState(marker);
  /**
   * Whether the open animation has finished. The body mounts its sections
   * below the fold (places, subtasks, notes, attachments, repeat) only then, so
   * the frames the sheet rises in are not also the frames those mount in.
   */
  const [opened, setOpened] = useState(false);
  /**
   * Which way the last drill went, so the new body can slide in from the side
   * it came from. Null on a fresh open, which has the sheet's rise instead.
   */
  const [drill, setDrill] = useState<"in" | "out" | null>(null);
  if (marker !== rootedMarker) {
    setRootedMarker(marker);
    setOpened(false);
    setDrill(null);
    if (visible) closingRef.current = false;
    if (visible) setActiveTask(task);
  }
  const activeIdRef = useRef(activeTask?.id);
  activeIdRef.current = activeTask?.id;
  const navigateTask = useCallback((next: Task) => {
    setDrill(next.parent_task_id === activeIdRef.current ? "in" : "out");
    setActiveTask(next);
  }, []);
  // Each open gets a number, and only the current open's callback may mark it
  // finished. An open replaced mid-rise (a different task handed in while the
  // sheet is still rising) cancels its animation, and that callback would
  // otherwise mark the new open finished before it had started.
  const openGenRef = useRef(0);
  const markOpened = useCallback((gen: number) => {
    if (gen === openGenRef.current) setOpened(true);
  }, []);

  // Slide the sheet up whenever it becomes visible.
  //
  // Keyed on `marker`, not on the `task` object. Identity is the wrong trigger:
  // every autosave calls `invalidateTasks`, and a caller that passed a row
  // straight from the refreshed query would hand us a new object mid-edit —
  // re-running this, dropping the sheet to the floor and sliding it back up
  // under the user's hands. The id and visibility are what actually changed
  // when a *different* task is opened.
  useEffect(() => {
    if (!visible || !task) return;
    const gen = ++openGenRef.current;
    translateY.value = sheetH;
    hapticLight();
    translateY.value = withTiming(
      0,
      {
        duration: reduceMotionRef.current ? 0 : SHEET_OPEN_MS,
        // Fast off the mark, easing into place: the sheet answers the tap on
        // the first frame and settles rather than arriving at full speed.
        easing: Easing.out(Easing.cubic),
      },
      // Finished or not: a drag that catches the sheet mid-rise cancels this
      // animation, and the body must still get its sections.
      () => {
        "worklet";
        runOnJS(markOpened)(gen);
      }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marker]);

  /** Runs on the JS thread once the sheet is off-screen. */
  const finishClose = useCallback(() => {
    closeRef.current();
  }, []);

  /**
   * The sheet has four ways out — Android back, the backdrop, the swipe-down
   * and the body's own Close button — but only the body knows whether an edit
   * is still stranded off the server. It registers a guard here.
   *
   * Two representations of the same fact, because the drag handler is a worklet
   * on the UI thread and can't read a JS ref: `closeGuardRef` for the JS-thread
   * paths, `closeBlocked` (a shared value) for the gesture.
   */
  const closeGuardRef = useRef<CloseGuard | null>(null);
  const closeBlocked = useSharedValue(false);
  const registerCloseGuard = useCallback(
    (guard: CloseGuard | null) => {
      closeGuardRef.current = guard;
      closeBlocked.value = guard?.blocked ?? false;
    },
    [closeBlocked]
  );
  /** Put the body's prompt up. Safe to call from `runOnJS`. */
  const promptDiscard = useCallback(() => {
    closeGuardRef.current?.prompt();
  }, []);
  /** True when the guard has taken the close over, so the caller should stop. */
  const guardBlocksClose = () => {
    if (!closeGuardRef.current?.blocked) return false;
    promptDiscard();
    return true;
  };

  const animatedClose = useCallback(() => {
    // Never animate away underneath the prompt.
    if (guardBlocksClose()) return;
    translateY.value = withTiming(
      sheetHeight.value,
      {
        duration: reduceMotion ? 0 : SHEET_CLOSE_MS,
        easing: Easing.in(Easing.cubic),
      },
      (done) => {
        "worklet";
        if (done) runOnJS(finishClose)();
      }
    );
  }, [translateY, sheetHeight, reduceMotion, finishClose]);

  /**
   * Drag the sheet down to dismiss.
   *
   * No `runOnJS(true)`: the handlers below are worklets, so the finger moves the
   * sheet on the UI thread at display rate whatever JS is busy with.
   *
   * **The gesture activates manually, and fails outright the moment the body
   * has somewhere to scroll.** Sitting still while activated is not enough. An
   * active RNGH handler cancels the touch stream of the plain native views
   * under it, so a pan that activated over a scrolled body killed the scroll
   * and then declined to move the sheet — the drag did nothing at all. It was
   * intermittent because it was a race: Android's ScrollView claims a drag at
   * its ~8px slop and a slow drag reaches that first, but one fast flick can
   * clear `SHEET_DRAG_ACTIVATE_PX` inside a single move event and win. Swiping
   * *quickly* back up through a long task was the reliable way to see nothing
   * happen.
   *
   * `simultaneousWithExternalGesture(scrollRef)` is what used to be here, and
   * it never did anything: `convertToHandlerTag` resolves a ref by reading
   * `ref.current.handlerTag`, which only exists on RNGH's own components and on
   * gesture objects. `Reanimated.ScrollView` wraps React Native's, so the
   * relation resolved to -1 and was filtered out. Failing early needs no
   * relation — a gesture that never activates has nothing to be simultaneous
   * with — and it is the same rule the body/sheet handoff already stated.
   */
  const dismissPan = useMemo(
    () =>
      Gesture.Pan()
        .manualActivation(true)
        .onTouchesDown((e, manager) => {
          "worklet";
          // Only the first finger down starts a drag; a second one landing
          // mid-gesture must not re-datum it.
          if (e.numberOfTouches > 1) return;
          dragStartY.value = e.allTouches[0]?.absoluteY ?? 0;
          if (dragVerdict(scrollOffset.value, 0) === "yield") manager.fail();
        })
        .onTouchesMove((e, manager) => {
          "worklet";
          if (dragActive.value) return;
          const touch = e.allTouches[0];
          if (!touch) return;
          // Re-checked every move, not just at touch-down: a drag that starts at
          // the top, scrolls the body down and then reverses would otherwise
          // still be holding a claim on the sheet.
          const verdict = dragVerdict(
            scrollOffset.value,
            touch.absoluteY - dragStartY.value
          );
          if (verdict === "yield") manager.fail();
          else if (verdict === "activate") manager.activate();
        })
        .onStart(() => {
          "worklet";
          dragActive.value = true;
        })
        .onUpdate((e) => {
          "worklet";
          translateY.value = dragTranslation(e.translationY);
        })
        .onFinalize(() => {
          "worklet";
          dragActive.value = false;
        })
        .onEnd((e, success) => {
          "worklet";
          const h = sheetHeight.value;
          // A cancelled gesture is not a decision. Evaluating one would let the
          // sheet dismiss on a drag the system took away.
          if (!success) {
            translateY.value = withSpring(0, RETURN_SPRING);
            return;
          }
          if (shouldDismiss(e.translationY, e.velocityY, h)) {
            // A dismissal the body has vetoed springs back and hands the
            // explanation to JS, rather than leaving the sheet half-off screen
            // behind its own prompt.
            if (closeBlocked.value) {
              translateY.value = withSpring(0, RETURN_SPRING);
              runOnJS(promptDiscard)();
              return;
            }
            translateY.value = withTiming(
              h,
              {
                duration: closeDurationMs(e.translationY, e.velocityY, h),
                easing: Easing.out(Easing.quad),
              },
              (done) => {
                "worklet";
                if (done) runOnJS(finishClose)();
              }
            );
          } else {
            translateY.value = withSpring(0, RETURN_SPRING);
          }
        }),
    [
      translateY,
      sheetHeight,
      finishClose,
      dragStartY,
      dragActive,
      scrollOffset,
      closeBlocked,
      promptDiscard,
    ]
  );

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  /**
   * The scrim, derived from the sheet's own position rather than run as its own
   * timing. It used to be a flat `rgba(17,24,39,0.4)` on a `Modal` with
   * `animationType="none"` — so the room went dark in a single frame while the
   * sheet was still off the bottom of the screen, and snapped back to bright
   * only after the sheet had finished leaving. Sharing one value means it now
   * rises with the sheet and, more usefully, follows a *drag*: pull the
   * sheet halfway down and the view behind it is already half returned.
   */
  const backdropStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity(translateY.value, sheetHeight.value),
  }));

  const shown = visible && !!task;

  // Android's back button. `Modal`'s onRequestClose does this on iOS; the
  // Android sheet is not a `Modal` (see below), so it listens itself. It is
  // registered when the sheet opens, after the navigator's own handler, and
  // React Native calls the newest handler first, so back closes the editor
  // rather than the screen under it. A picker open over the editor is a
  // `Modal` with its own window and takes the press before this sees it.
  //
  // The close is read through a ref so the handler is registered once per
  // open. `animatedClose` changes with Reduce Motion, and re-registering then
  // would make the editor's handler the newest, so back would skip over a
  // location sheet open above it.
  const animatedCloseRef = useRef(animatedClose);
  animatedCloseRef.current = animatedClose;
  useEffect(() => {
    if (Platform.OS !== "android" || !shown) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      animatedCloseRef.current();
      return true;
    });
    return () => sub.remove();
  }, [shown]);

  // Once the keyboard has landed, make sure the focused field is above it.
  // Android only, and normally a no-op: the body shrinks by the keyboard's
  // height every frame (`KeyboardLift`), and a ScrollView that shrinks keeps
  // its focused child in view by itself. This catches whatever that misses,
  // such as a field whose height changed while the keyboard rose. iOS does the
  // same job natively with `automaticallyAdjustKeyboardInsets` on the body.
  useEffect(() => {
    if (Platform.OS !== "android" || !shown) return;
    let frame = 0;
    const sub = Keyboard.addListener("keyboardDidShow", () => {
      cancelAnimationFrame(frame);
      // One frame later, so the last frame of the lift has been laid out.
      frame = requestAnimationFrame(() => {
        revealFocusedField(scrollRef.current, scrollOffset, reduceMotionRef.current);
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      sub.remove();
    };
  }, [shown, scrollOffset]);

  const sheetBody = (
    <>
      <View style={styles.grabberWrap}>
        <View style={styles.grabber} />
      </View>
      {activeTask ? (
        // Keyed on the task, so a drill remounts the body. The slide
        // is on this wrapper rather than on the sheet, whose transform
        // belongs to the open and the drag.
        <Reanimated.View
          key={activeTask.id}
          style={styles.drillLayer}
          entering={
            drill === "in" ? DRILL_IN : drill === "out" ? DRILL_OUT : undefined
          }
        >
          <Inner
            task={activeTask}
            bodyReady={opened}
            onClose={animatedClose}
            onNavigateTask={navigateTask}
            scrollRef={scrollRef}
            scrollOffset={scrollOffset}
            registerCloseGuard={registerCloseGuard}
            closingRef={closingRef}
            hostOnSavedRef={onSavedRef}
          />
        </Reanimated.View>
      ) : null}
    </>
  );

  const sheet = (
    <View style={styles.overlay}>
      <Reanimated.View
        pointerEvents="none"
        style={[styles.backdrop, backdropStyle]}
      />
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={animatedClose}
        accessibilityLabel="Close editor"
      />
      <GestureHandlerRootView style={styles.ghRoot}>
        <GestureDetector gesture={dismissPan}>
          <Reanimated.View style={[styles.sheet, sheetStyle]}>
            {Platform.OS === "android" ? (
              <KeyboardLift>{sheetBody}</KeyboardLift>
            ) : (
              sheetBody
            )}
          </Reanimated.View>
        </GestureDetector>
      </GestureHandlerRootView>
    </View>
  );

  /**
   * **On Android the sheet is drawn in the app's root view, not in a `Modal`.**
   * React Native 0.81 gives a `Modal` a window of its own, and with
   * edge-to-edge on that window ignores `adjustResize`, while
   * `useAnimatedKeyboard` only watches the activity's window. So nothing here
   * could see the keyboard, and Notes, the tag field and "Add subtask" were
   * typed behind it. `RootPortal` draws the same tree in the activity's window
   * instead (components/RootOverlay.tsx), where `KeyboardLift` can follow the
   * keyboard every frame. Everything above this line still runs here, in the
   * caller's tree, so the props and every call site are unchanged.
   *
   * iOS keeps the `Modal`. A `transparentModal` route (quick-add, a task link)
   * is a separately presented view controller there, so the root view is
   * behind it, and the keyboard was never hidden from an iOS `Modal` anyway.
   */
  if (Platform.OS === "android") {
    return shown ? <RootPortal>{sheet}</RootPortal> : null;
  }

  return (
    <Modal
      visible={shown}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={animatedClose}
    >
      {sheet}
    </Modal>
  );
}

/**
 * Shrink the sheet's contents by the keyboard's height, every frame, on the UI
 * thread. Android only (see the root component).
 *
 * Padding rather than a transform: the body has to get shorter so it can
 * scroll its lower fields up into the space that is left. Moving the whole
 * sheet up would push its top off the screen. The bottom bar rides above the
 * keyboard, so Close stays reachable while typing.
 *
 * The sheet reaches to the bottom of the screen, under the navigation bar, and
 * so does the reported height, so the two line up with no inset to subtract.
 *
 * Its own component so the keyboard is only tracked while the sheet is open.
 * Every list screen keeps an editor mounted and hidden.
 */
function KeyboardLift({ children }: { children: React.ReactNode }) {
  const styles = useStyles();
  const keyboard = useAnimatedKeyboard({
    isStatusBarTranslucentAndroid: true,
    isNavigationBarTranslucentAndroid: true,
  });
  const liftStyle = useAnimatedStyle(() => ({
    paddingBottom: Math.max(keyboard.height.value, 0),
  }));
  return (
    <Reanimated.View style={[styles.keyboardLift, liftStyle]}>
      {children}
    </Reanimated.View>
  );
}

/**
 * Scroll the editor's body so the focused text field is on screen. A field
 * outside the body (the location sheet's search, a picker) is left alone:
 * `measureLayout` against the body fails for anything that is not inside it.
 */
function revealFocusedField(
  // Typed by what is used. `React.ComponentRef<typeof Reanimated.ScrollView>`
  // resolves to `never` with the current Reanimated types, which made the
  // `scrollTo` call below a type error.
  scroll: {
    scrollTo: (options: { y: number; animated?: boolean }) => void;
  } | null,
  scrollOffset: SharedValue<number>,
  reduceMotion: boolean
) {
  const input = TextInput.State.currentlyFocusedInput();
  if (!input || !scroll) return;
  const scrollNode = (
    scroll as unknown as { getNativeScrollRef?: () => unknown }
  ).getNativeScrollRef?.();
  if (!scrollNode) return;
  const body = scrollNode as typeof input;
  input.measureLayout(
    body,
    () => {
      body.measureInWindow((_vx, viewTop, _vw, viewHeight) => {
        input.measureInWindow((_fx, fieldTop, _fw, fieldHeight) => {
          const delta = revealScrollDelta({
            fieldTop,
            fieldBottom: fieldTop + fieldHeight,
            viewTop,
            viewBottom: viewTop + viewHeight,
            margin: 16,
          });
          if (delta === 0) return;
          scroll.scrollTo({
            y: Math.max(0, scrollOffset.value + delta),
            animated: !reduceMotion,
          });
        });
      });
    },
    () => {}
  );
}

function Inner({
  task,
  bodyReady,
  onClose,
  onNavigateTask,
  scrollRef,
  scrollOffset,
  registerCloseGuard,
  closingRef,
  hostOnSavedRef,
}: {
  task: Task;
  /** True once the sheet is really closing, as opposed to drilling. */
  closingRef: React.RefObject<boolean>;
  /** The host's post-close callback, run after the last save lands. */
  hostOnSavedRef: React.RefObject<(() => void) | undefined>;
  /** The sheet has finished rising; mount the sections below the fold. */
  bodyReady: boolean;
  onClose: () => void;
  /** Drill the sheet to another task (a subtask, or this task's parent). */
  onNavigateTask: (task: Task) => void;
  /** The sheet's dismiss gesture defers to this list; see the root component. */
  scrollRef: React.RefObject<React.ComponentRef<typeof Reanimated.ScrollView> | null>;
  /** Body scroll offset, written on the UI thread for that same gesture. */
  scrollOffset: SharedValue<number>;
  /** Hand the sheet a veto over its own dismissal; null clears it. */
  registerCloseGuard: (guard: CloseGuard | null) => void;
}) {
  const styles = useStyles();
  const c = useColors();
  const lift = useLift();
  const tasksApiMemo = useMemo(() => {
    // Lazy require avoids loading TasksApi at module init.
    const { TasksApi } = require("@do-done/api-client") as typeof import("@do-done/api-client");
    // Guarded, so autosave cannot overtake a queued write to this task.
    return guardTasksApi(new TasksApi(supabase, task.user_id));
  }, [task.user_id]);

  const attachmentsApiMemo = useMemo(() => {
    const { AttachmentsApi } =
      require("@do-done/api-client") as typeof import("@do-done/api-client");
    return new AttachmentsApi(supabase, task.user_id);
  }, [task.user_id]);

  // The sheet closes before the delete lands, so the toast has to come from the
  // provider in `_layout` rather than from anything inside this tree.
  const toast = useUndoToast();

  // Parent task, resolved when the open task is a subtask, so the header can
  // offer a way back up. Doubles as the navigation target (no extra fetch on tap).
  // Starts null every mount; the sheet body is keyed on the task id, so
  // navigating remounts this fresh rather than needing a reset here.
  // Seeded from the cache so the crumb names the parent in the first frame
  // rather than reading "Parent task" until the fetch lands.
  const [parentTask, setParentTask] = useState<Task | null>(() =>
    task.parent_task_id ? cachedTask(task.parent_task_id) : null
  );
  // The fetch runs only when nothing was cached. After a drill, the cached copy
  // is the fresher one: it has the parent's last save patched in, while a fetch
  // can race that save's PATCH and return the row from before it.
  const parentSeeded = useRef(parentTask !== null);
  useEffect(() => {
    const parentId = task.parent_task_id;
    if (!parentId || parentSeeded.current) return;
    let cancelled = false;
    (async () => {
      const { data } = await tasksApiMemo.getById(parentId);
      // Keep the cached copy if the fetch fails, rather than blanking the crumb.
      if (!cancelled && data) setParentTask(data);
    })();
    return () => {
      cancelled = true;
    };
  }, [task.parent_task_id, tasksApiMemo]);

  // Each save patches the row into the cached lists; the full refetch waits
  // until this body unmounts. Refetching on every save meant a pause between
  // words refetched every list under the sheet, on the JS thread the title
  // field was using. The unmount is what every close path has in common
  // (swipe, backdrop, back button, Close, and a drill to another task), and a
  // save still queued then is waited for, so the refetch reads the row after
  // it. See `lib/editor-reconcile.ts`.
  const reconcilerRef = useRef<EditorReconciler<Task> | null>(null);
  if (!reconcilerRef.current) {
    reconcilerRef.current = createEditorReconciler<Task>({
      patch: patchSavedTask,
      invalidate: invalidateTasks,
      // The host hears about a real close, not a drill. Every host today passes
      // `invalidateTasks`, which has just run when something saved, so it is
      // skipped then rather than refetching every list a second time.
      afterClose: (saved) => {
        if (!closingRef.current) return;
        const hostOnSaved = hostOnSavedRef.current;
        if (!hostOnSaved) return;
        if (saved && hostOnSaved === invalidateTasks) return;
        hostOnSaved();
      },
    });
  }
  // The row the save sent. Read at save time, which for the flush on unmount
  // is after the last render: the ref still holds what that render showed.
  const currentRef = useRef(task);
  const onSaved = useCallback(() => {
    reconcilerRef.current?.saved(currentRef.current);
  }, []);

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
  } = useAutoSaveTask(task, tasksApiMemo, { onSaved });
  currentRef.current = current;

  // Declared after `useAutoSaveTask`, so on unmount its cleanup runs after the
  // hook's own, which is where a queued save is flushed. `saveStatus` from the
  // last render says whether one was queued or in flight.
  const saveStatusRef = useRef(saveStatus);
  saveStatusRef.current = saveStatus;
  useEffect(
    () => () => {
      const s = saveStatusRef.current;
      reconcilerRef.current?.closed(s === "pending" || s === "saving");
    },
    []
  );

  // Where a voice note's words land. The task already has a title by the time
  // the editor is open, so a dictation is an addition to Notes rather than a
  // new task's text — which is the one place the split from `splitTranscript`
  // deliberately doesn't apply.
  //
  // The description is read through a ref rather than closed over: `current`
  // changes on every keystroke, and a callback that changed with it would
  // defeat the memo on `AttachmentsSection` that exists to sit those renders
  // out.
  const descriptionRef = useRef(current.description);
  descriptionRef.current = current.description;
  const appendVoiceTranscript = useCallback(
    (transcript: string) =>
      setField(
        "description",
        appendTranscript(descriptionRef.current, transcript)
      ),
    [setField]
  );

  // Busyness dots, keyed by date so ranges from different months merge cleanly.
  // The calendar starts with the default two-week window; the full-month picker
  // requests additional ranges via onRangeChange (see fetchRange below).
  const [busyByDate, setBusyByDate] = useState<Map<string, DayBusyness>>(
    () => new Map()
  );
  const fetchedRanges = useRef<Set<string>>(new Set());

  const fetchRange = useCallback(
    async (startDate: string, endDate: string) => {
      const key = `${startDate}:${endDate}`;
      if (fetchedRanges.current.has(key)) return;
      fetchedRanges.current.add(key);
      const api = new BusynessApi(supabase, task.user_id);
      const { data, error } = await api.getTasksRange(startDate, endDate);
      if (error) {
        fetchedRanges.current.delete(key); // allow a later retry
        return;
      }
      setBusyByDate((prev) => {
        const next = new Map(prev);
        for (const d of data) next.set(d.date, d);
        return next;
      });
    },
    [task.user_id]
  );

  useEffect(() => {
    const sow = startOfWeek(new Date());
    const end = new Date(sow);
    end.setDate(end.getDate() + 13);
    fetchRange(ymd(sow), ymd(end));
  }, [fetchRange]);

  const busyness = useMemo(
    () => Array.from(busyByDate.values()),
    [busyByDate]
  );

  const handleUndo = useCallback(async () => {
    await undoAll();
  }, [undoAll]);

  // Written from the UI thread, so the offset the dismiss gesture reads is the
  // one on screen — a JS `onScroll` would be a frame or more behind, which is
  // exactly the window in which a fast flick gets misread as a sheet drag.
  const scrollHandler = useAnimatedScrollHandler((e) => {
    scrollOffset.value = e.contentOffset.y;
  });

  // The offset belongs to the ScrollView below, but the shared value holding it
  // lives one component up, where the gesture can read it — and those two have
  // different lifetimes. RN's `Modal` renders null while it is hidden, so the
  // body unmounts on close and comes back scrolled to the top, while the shared
  // value still reads wherever the *last* task was left. The gesture then
  // believed a fresh body was scrolled and refused to take a single drag: swipe
  // to dismiss silently stopped working until you scrolled the body to its top.
  // Same story for a drill-down, which remounts this on the new task's id.
  useEffect(() => {
    scrollOffset.value = 0;
  }, [scrollOffset]);

  // Stable identity so the calendar below can skip re-rendering on keystrokes.
  const onPickDate = useCallback(
    (date: string) => {
      setField("scheduled_date", date);
    },
    [setField]
  );
  // Same reason: the time chip lives in the calendar's own action row now, so
  // an inline arrow here would hand `ScheduleCalendar` a new prop on every
  // keystroke and defeat the memo it exists behind.
  const onChangeScheduledTime = useCallback(
    (t: string | null) => {
      setField("scheduled_time", t);
    },
    [setField]
  );

  // Projects created via the picker are merged locally so the field reflects
  // them immediately; the query invalidate in createProject reconciles.
  // Declared above `absorbTitle` because a typed `#name` is matched against
  // this list, inline-created projects included.
  const { data: projectsData } = useProjects();
  const [createdProjects, setCreatedProjects] = useState<Project[]>([]);
  const allProjects = useMemo(
    () => [...(projectsData ?? []), ...createdProjects],
    [projectsData, createdProjects]
  );

  /**
   * Absorb `#token` shortcuts out of the title into their real fields.
   *
   * `flushTrailing` is for blur / close, where end-of-input terminates the last
   * token — without it the trailing space is the only terminator, so a title
   * finished as "buy toothpaste #xs" saved the token verbatim.
   */
  const absorbTitle = (raw: string, flushTrailing = false) => {
    // The field wraps but is still one logical line — a pasted newline would
    // otherwise ride into the title and break every single-line rendering of it.
    const v = raw.replace(/\s*\r?\n\s*/g, " ");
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
      if (stripped !== current.title) setField("title", stripped);
    } else if (v !== current.title) {
      // Only write on a real change. Blur runs this on every focus loss, and an
      // unconditional `setField` would mark an untouched task dirty — flipping
      // the save indicator and firing a pointless PATCH.
      setField("title", v);
    }
  };

  const handleTitleChange = (raw: string) => absorbTitle(raw);

  /** Blur fires on Return too (`submitBehavior="blurAndSubmit"`). */
  const handleTitleBlur = () => absorbTitle(current.title, true);

  /** Tapping "Close" can tear the sheet down without the title input ever
   *  blurring, so absorb a trailing token here as well. `onClose` animates the
   *  sheet out before it unmounts, which leaves the autosave room to commit. */
  const handleCloseFromBar = () => {
    absorbTitle(current.title, true);
    onClose();
  };

  /**
   * "+ tag" classifies what it is given exactly as a typed `#token` in the
   * title would — so `personal` here files the task into the Personal project
   * rather than minting a tag that happens to spell its name.
   */
  // `useCallback`ed so the memoised `TagRow` sits out title keystrokes. Both
  // change when the tags do, which is when the row has something new to draw.
  const tags = current.tags;
  const handleAddTag = useCallback((token: string) => {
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
        if (tags.includes(classified.tag)) return;
        setField("tags", [...tags, classified.tag]);
    }
  }, [allProjects, tags, setField]);

  const handleRemoveTag = useCallback(
    (tag: string) => {
      setField(
        "tags",
        tags.filter((t) => t !== tag)
      );
    },
    [tags, setField]
  );

  const [priPickerOpen, setPriPickerOpen] = useState(false);
  const [estPickerOpen, setEstPickerOpen] = useState(false);
  const [projectPickerOpen, setProjectPickerOpen] = useState(false);
  const [statusPickerOpen, setStatusPickerOpen] = useState(false);
  const [locationSheetOpen, setLocationSheetOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [findTimeOpen, setFindTimeOpen] = useState(false);

  // Stable handlers for the memoised fields below.
  const openFindTime = useCallback(() => setFindTimeOpen(true), []);
  // A picked slot goes through `setField`, like every other edit here, so it
  // reaches the server through the editor's own autosave. Writing it with
  // `updateTask` instead would race that autosave, which holds the row as the
  // editor last saw it.
  const pickSlot = useCallback(
    (p: SlotPick) => {
      setField("scheduled_date", p.scheduled_date);
      setField("scheduled_time", p.scheduled_time);
      setField("duration_minutes", p.duration_minutes);
    },
    [setField]
  );
  const openEstimatePicker = useCallback(() => setEstPickerOpen(true), []);
  const openStatusPicker = useCallback(() => setStatusPickerOpen(true), []);
  const onChangeNotes = useCallback(
    (v: string | null) => setField("description", v),
    [setField]
  );

  // Delete lives in the top-bar overflow menu now, not loose in the bottom bar
  // next to the dismiss control.
  // A save that failed and whose edit the server still doesn't have.
  // `lastError` only clears on a success, so this survives the user typing
  // again after a failure — which is when closing would cost the most. A merely
  // *pending* save isn't in here: `flushOnExit` persists those, and prompting
  // during the 250ms debounce would fire on every dismissal.
  const closeWouldLoseWork = hasUnsavedWork && lastError !== null;

  const promptDiscard = useCallback(() => {
    Alert.alert(
      "This task hasn\u2019t saved",
      lastError
        ? `${lastError.message} Closing now loses that change.`
        : "The last change couldn\u2019t be saved. Closing now loses it.",
      [
        { text: "Keep editing", style: "cancel" },
        { text: "Retry save", onPress: retry },
        { text: "Close anyway", style: "destructive", onPress: onClose },
      ]
    );
  }, [lastError, retry, onClose]);

  useEffect(() => {
    registerCloseGuard({ blocked: closeWouldLoseWork, prompt: promptDiscard });
    return () => registerCloseGuard(null);
  }, [closeWouldLoseWork, promptDiscard, registerCloseGuard]);

  /**
   * Delete from the editor: no confirmation, and a real way back.
   *
   * It used to ask, because the delete was a hard delete and there would have
   * been nothing to offer afterwards. The row survives now, so the toast can
   * simply take it back — and the delete goes through `deleteTask` rather than
   * the API directly, which is what patches the cache and gives the row behind
   * the sheet its exit.
   */
  const confirmDelete = useCallback(() => {
    // Stand the guard down first: the task is going, so there's no unsaved edit
    // left to rescue, and prompting to save a deleted task's notes would be
    // nonsense.
    registerCloseGuard(null);
    onClose();
    const title = current.title;
    void deleteTask(task.id, { holdMs: TASK_DELETE_EXIT_MS })
      .then((ids) => {
        toast.show({
          message: `Deleted “${title}”`,
          undo: async () => {
            try {
              await restoreTasks(ids);
            } catch {
              toast.show({ message: `Couldn't bring “${title}” back` });
            }
          },
        });
      })
      .catch((e) => {
        console.error("Delete failed:", e);
        toast.show({ message: `Couldn't delete “${title}”` });
      });
  }, [current.title, task.id, onClose, registerCloseGuard, toast]);

  // Drives the completion circle beside the title. STATUS_CONFIG[status] can be
  // undefined for an unmigrated DB still serving legacy values — guard before
  // reading .color, as the row does.
  const titleCompleted =
    current.status === "done" || current.status === "cancelled";
  const titleStatusColor = lift(
    STATUS_CONFIG[current.status]?.color ?? c.noProjectRing
  );
  // Recurrence is a rare setting — keep it folded behind a one-line toggle.
  const [repeatOpen, setRepeatOpen] = useState(false);

  const { data: taskLocations = [] } = useTaskLocations(task.id);

  const selectedProject = current.project_id
    ? allProjects.find((p) => p.id === current.project_id) ?? null
    : null;
  // The project colour, darkened enough to read as text on white. A hue that
  // works as a 76px banner rarely works as 22px type on a light background.
  // On dark the same colour is lifted toward white instead, which is what
  // makes it read on the dark sheet.
  const inkBase = selectedProject?.color ?? NO_PROJECT_COLOR;
  const accentInk =
    c.scheme === "dark" ? lift(inkBase) : shiftHue(inkBase, 0, 0.26);

  const handleProjectCreate = useCallback(
    async (name: string, color: string): Promise<Project | null> => {
      try {
        const created = await createProject({ name, color });
        setCreatedProjects((prev) => [...prev, created]);
        return created;
      } catch {
        return null;
      }
    },
    []
  );

  return (
    <View style={styles.sheetContent}>
      {/* The banner carries the project, and nothing else about the task: hue
          and texture are spent on identity, so a second signal borrowing
          either would read as "something about the project". The sheet's own
          chrome — save state, undo, menu — rides *on* it rather than in a bar
          above it: on a phone that bar cost 46px of height before the title,
          and the banner has room for it.

          The one exception is a P1/P2 stripe along the very top edge, which is
          urgency and is allowed to shout. It draws nothing below P2. */}
      <View
        style={[
          styles.priorityStripe,
          { backgroundColor: lift(PRIORITY_STRIPE_COLORS[current.priority]) },
        ]}
      />
      <TaskCover
        project={selectedProject}
        priority={current.priority}
        onPressProject={() => setProjectPickerOpen(true)}
        onPressPriority={() => setPriPickerOpen(true)}
      >
        <SaveStatusDot status={saveStatus} onCover />
        <View style={{ flex: 1 }} />
        {hasChanges ? (
          <Pressable onPress={handleUndo} hitSlop={8} style={styles.coverUndo}>
            <Text style={styles.coverUndoText}>↶ Undo</Text>
          </Pressable>
        ) : null}
        <Pressable
          onPress={() => setMenuOpen(true)}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Task menu"
          style={styles.menuBtn}
        >
          <View style={styles.menuDotOnCover} />
          <View style={styles.menuDotOnCover} />
          <View style={styles.menuDotOnCover} />
        </Pressable>
      </TaskCover>

      {/* Above the scroll view, so a failure can't be scrolled out of sight
          while the user carries on editing. The dot alone can't carry this: it
          has no tooltip to fall back on here at all. */}
      {saveStatus === "error" && lastError ? (
        <View style={styles.saveErrorBanner}>
          <Text style={styles.saveErrorText} numberOfLines={3}>
            {lastError.message}
          </Text>
          <Pressable
            onPress={retry}
            hitSlop={8}
            accessibilityRole="button"
            style={styles.saveErrorRetry}
          >
            <Text style={styles.saveErrorRetryText}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      {/* When the open task is a subtask, offer a way back up to its parent —
          the sheet drills in place, so this is the climb-out. */}
      {current.parent_task_id ? (
        <Pressable
          onPress={() => {
            if (parentTask) onNavigateTask(parentTask);
          }}
          disabled={!parentTask}
          style={styles.parentCrumb}
          accessibilityLabel={
            parentTask ? `Back to ${parentTask.title}` : "Back to parent task"
          }
        >
          <Text style={styles.parentCrumbArrow}>←</Text>
          <Text style={styles.parentCrumbText} numberOfLines={1}>
            {parentTask ? parentTask.title : "Parent task"}
          </Text>
        </Pressable>
      ) : null}

      <Reanimated.ScrollView
        ref={scrollRef}
        onScroll={scrollHandler}
        scrollEventThrottle={16}
        // No rubber-band at the top: the sheet's own drag begins there, and an
        // overscrolling list underneath it would be a second thing moving.
        bounces={false}
        overScrollMode="never"
        keyboardShouldPersistTaps="handled"
        // iOS: inset the body by the keyboard and scroll the focused field
        // into view, in step with the keyboard's own animation. Android
        // ignores this and shrinks the sheet instead (`KeyboardLift`).
        automaticallyAdjustKeyboardInsets
        style={styles.body}
        contentContainerStyle={styles.bodyContent}
      >
        {/* Title input */}
        <View style={styles.inputWrap}>
          {/* The completion circle from a task row, brought into the editor so
              completing the open task is one tap here too — it was previously
              reachable only as one of seven rows in the Status picker. Writes
              through setField, so the Status field stays in sync. */}
          <View style={styles.titleRow}>
            <Pressable
              onPress={() =>
                setField("status", titleCompleted ? "not_started" : "done")
              }
              hitSlop={10}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: titleCompleted }}
              accessibilityLabel={
                titleCompleted ? "Mark incomplete" : "Mark complete"
              }
              style={[
                styles.titleCheckbox,
                {
                  borderColor: titleCompleted ? c.borderStrong : titleStatusColor,
                  backgroundColor: titleCompleted ? c.borderStrong : "transparent",
                },
              ]}
            >
              {titleCompleted ? (
                <Text style={styles.titleCheckMark}>✓</Text>
              ) : null}
            </Pressable>
            <TextInput
              value={current.title}
              onChangeText={handleTitleChange}
              onBlur={handleTitleBlur}
              placeholder="Task title…"
              placeholderTextColor={c.textFaint}
              // A long title has to be readable in full, so the box grows with
              // the text instead of scrolling it sideways past the edge. Return
              // still closes the keyboard — the wrap is visual, not a newline.
              // The circle is top-aligned in the row, so it stays on the first
              // line as the box grows.
              multiline
              submitBehavior="blurAndSubmit"
              returnKeyType="done"
              style={[styles.titleInput, styles.titleInputFlex]}
            />
          </View>
          <TagRow
            tags={tags}
            onAdd={handleAddTag}
            onRemove={handleRemoveTag}
          />
        </View>

        {/* DATE. Relative reading first and large: on a personal list
            "tomorrow" is the answer and "Tuesday, August 5th" is the receipt,
            so the receipt is the one set small.

            This section and every one below it carry `layout={BODY_LAYOUT}`,
            so when one changes height (the calendar growing a week or a month,
            the title wrapping, a tag added, Repeat opening) the rest glide to
            their new place instead of jumping. */}
        <Reanimated.View layout={BODY_LAYOUT} style={{ marginTop: 16 }}>
          <View style={styles.rowHead}>
            <Text style={[styles.whenBig, { color: accentInk }]}>
              {current.scheduled_date
                ? capitalizeFirst(formatRelativeDay(current.scheduled_date))
                : "Not scheduled"}
            </Text>
            {current.scheduled_date ? (
              <Text style={styles.sectionValueHint}>
                {formatFullDate(current.scheduled_date)}
              </Text>
            ) : null}
            {current.scheduled_date && current.scheduled_time ? (
              <Text style={[styles.sectionValueTime, { color: accentInk }]}>
                {formatTimeOfDay(current.scheduled_time)}
              </Text>
            ) : null}
          </View>
          <ScheduleCalendar
            scheduledDate={current.scheduled_date}
            scheduledTime={current.scheduled_time}
            busyness={busyness}
            onPickDate={onPickDate}
            onChangeScheduledTime={onChangeScheduledTime}
            onRangeChange={fetchRange}
            onFindTime={openFindTime}
          />
        </Reanimated.View>

        {/* Estimate and status, side by side and equally wide. Priority left
            this row for the cover, where it now names itself at every rank —
            keeping a second named control down here would be the duplication
            the banner's old marks were removed for. Status arrives from a
            labelled row of its own below the pickers, which is a lot of
            furniture for one word. */}
        <Reanimated.View layout={BODY_LAYOUT} style={styles.metaFieldsRow}>
          <MetaField
            label="Estimate"
            value={estimateLabel(current.duration_minutes)}
            dotColor={current.duration_minutes ? c.accent : c.borderStrong}
            muted={!current.duration_minutes}
            onPress={openEstimatePicker}
          />
          <MetaField
            label="Status"
            value={STATUS_CONFIG[current.status].label}
            dotColor={lift(STATUS_CONFIG[current.status].color)}
            onPress={openStatusPicker}
          />
        </Reanimated.View>

        {/* Below the fold: mounted once the sheet has finished rising, then
            faded in. They used to mount in the same frame the rise started,
            which is when the sheet could least afford the work. Nothing above
            them moves when they arrive, because they are added below
            everything already on screen. */}
        {/* Location reminders — folded like Repeat, since most tasks have none */}
        {bodyReady ? (
          <Reanimated.View
            layout={BODY_LAYOUT}
            entering={BODY_FADE_IN}
            style={{ marginTop: 14 }}
          >
            <Pressable
              onPress={() => setLocationSheetOpen(true)}
              hitSlop={6}
              style={styles.repeatToggle}
            >
              <Text style={styles.repeatToggleText} numberOfLines={1}>
                📍 {locationReminderLabel(taskLocations)}
              </Text>
              <Text style={styles.repeatToggleChevron}>▸</Text>
            </Pressable>
          </Reanimated.View>
        ) : null}

        {locationSheetOpen ? (
          <LocationReminderSheet
            visible={locationSheetOpen}
            taskId={task.id}
            onClose={() => setLocationSheetOpen(false)}
          />
        ) : null}

        <PickerSheet
          visible={priPickerOpen}
          title="Priority"
          options={PRIORITY_PICKER_OPTIONS.map((p) => ({
            key: p.value,
            code: p.code,
            label: p.label,
          }))}
          selectedKey={current.priority}
          onSelect={(key) => {
            // Re-picking the row the task already has leaves it there. It
            // used to clear to p4, which meant confirming an Urgent task was
            // Urgent silently demoted it to Low.
            setField("priority", key as TaskPriority);
            setPriPickerOpen(false);
          }}
          onClose={() => setPriPickerOpen(false)}
          accentByKey={(key) => lift(PRIORITY_COLORS[key as TaskPriority])}
        />
        <PickerSheet
          visible={estPickerOpen}
          title="Estimate"
          options={[
            ...ESTIMATE_PICKER_OPTIONS.map((b) => ({
              key: String(b.minutes),
              code: b.code,
              label: b.label,
            })),
            // The only way back to "unestimated" once a value has been set,
            // and the only clear either picker offers: a row you can see
            // beats re-picking the row that's already ticked, which is
            // indistinguishable from confirming it.
            ...(current.duration_minutes
              ? [{ key: "none", code: "", label: "No estimate" }]
              : []),
          ]}
          selectedKey={(() => {
            const idx = estimateBarIndex(current.duration_minutes);
            return idx >= 0 ? String(ESTIMATE_BUCKETS[idx]) : "";
          })()}
          onSelect={(key) => {
            setField(
              "duration_minutes",
              key === "none" ? null : parseInt(key, 10)
            );
            setEstPickerOpen(false);
          }}
          accentByKey={(key) => (key === "none" ? c.borderStrong : c.accent)}
          onClose={() => setEstPickerOpen(false)}
        />

        <PickerSheet
          visible={statusPickerOpen}
          title="Status"
          options={STATUS_PICKER_OPTIONS}
          selectedKey={current.status}
          onSelect={(key) => {
            setField("status", key as TaskStatus);
            setStatusPickerOpen(false);
          }}
          onClose={() => setStatusPickerOpen(false)}
          accentByKey={(key) => lift(STATUS_CONFIG[key as TaskStatus].color)}
        />

        <ProjectPickerSheet
          visible={projectPickerOpen}
          projects={allProjects}
          selectedId={current.project_id}
          onSelect={(id) => setField("project_id", id)}
          onClose={() => setProjectPickerOpen(false)}
          onCreate={handleProjectCreate}
        />

        <FindTimeSheet
          visible={findTimeOpen}
          taskId={current.id}
          durationMinutes={current.duration_minutes}
          onPick={pickSlot}
          onClose={() => setFindTimeOpen(false)}
        />

        {bodyReady ? (
        <Reanimated.View layout={BODY_LAYOUT} entering={BODY_FADE_IN}>
        {/* Subtasks */}
        <Reanimated.View layout={BODY_LAYOUT}>
          <SubtasksSection
            parentId={current.id}
            parentDepth={current.depth}
            tasksApi={tasksApiMemo}
            onOpenSubtask={onNavigateTask}
          />
        </Reanimated.View>

        {/* Notes */}
        <Reanimated.View layout={BODY_LAYOUT} style={{ marginTop: 18 }}>
          <View style={styles.rowHead}>
            <Text style={styles.sectionLabel}>Notes</Text>
          </View>
          <MemoNotesField
            value={current.description}
            onChange={onChangeNotes}
            error={fieldErrors.description}
          />
        </Reanimated.View>

        {/* Attachments — including the mic, since a recording lands here as a
            file and only its transcript belongs to Notes above. */}
        <Reanimated.View layout={BODY_LAYOUT}>
          <AttachmentsSection
            taskId={current.id}
            api={attachmentsApiMemo}
            onTranscript={appendVoiceTranscript}
          />
        </Reanimated.View>

        {/* Repeat — rare, so it stays folded behind a one-line toggle */}
        <Reanimated.View layout={BODY_LAYOUT} style={{ marginTop: 14 }}>
          <Pressable
            onPress={() => setRepeatOpen((o) => !o)}
            hitSlop={6}
            style={styles.repeatToggle}
          >
            <Text style={styles.repeatToggleText}>
              ↻{" "}
              {current.recurrence_rule
                ? `Repeats ${recurrenceShortLabel(current.recurrence_rule).toLowerCase()}`
                : "Repeat"}
            </Text>
            <Text style={styles.repeatToggleChevron}>
              {repeatOpen ? "▾" : "▸"}
            </Text>
          </Pressable>
          {repeatOpen ? (
            <Reanimated.View
              entering={BODY_FADE_IN}
              exiting={BODY_FADE_OUT}
              style={{ marginTop: 8 }}
            >
              <RepeatRow
                value={current.recurrence_rule}
                onChange={(rule) => setField("recurrence_rule", rule)}
              />
            </Reanimated.View>
          ) : null}
        </Reanimated.View>
        </Reanimated.View>
        ) : null}
      </Reanimated.ScrollView>

      {/* Dismisses the editor. Deliberately quiet: everything auto-saves, so
          there is nothing to commit here, and this used to be a primary button
          wearing a green ✓ labelled "Done" — which read as "complete the task"
          rather than "close the editor". The ✓ now belongs to the title circle
          alone. */}
      <View style={styles.bottomBar}>
        <Pressable
          onPress={handleCloseFromBar}
          accessibilityRole="button"
          accessibilityLabel="Close editor"
          style={styles.closeBarBtn}
        >
          <Text style={styles.closeBarBtnLabel}>Close</Text>
        </Pressable>
      </View>

      <TaskMenuSheet
        visible={menuOpen}
        onClose={() => setMenuOpen(false)}
        onDelete={confirmDelete}
      />
    </View>
  );
}

// Top-bar overflow menu. Holds the actions that shouldn't sit in the chrome
// competing with the task's own controls — Delete was previously loose in the
// bottom bar, a red button one slip away from the dismiss control.
function TaskMenuSheet({
  visible,
  onClose,
  onDelete,
}: {
  visible: boolean;
  onClose: () => void;
  onDelete: () => void;
}) {
  const styles = useStyles();
  // The confirmation is an Alert. On iOS it waits for this sheet to finish
  // leaving, for the same reason ListActionsMenu's rows do.
  const { runAfterDismiss, onDismiss } = useRunAfterDismiss();
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      onDismiss={onDismiss}
      style={styles.pickerSheet}
    >
      <Text style={styles.pickerTitle}>Task actions</Text>
      <Pressable
        onPress={() => {
          // Dismiss first: the confirmation would otherwise stack on top of
          // this sheet.
          onClose();
          runAfterDismiss(onDelete);
        }}
        style={styles.menuRow}
      >
        <Text style={styles.menuRowDestructive}>Delete task</Text>
      </Pressable>
    </BottomSheet>
  );
}

// ─── Styles ─────────────────────────────────────────────────

const useStyles = makeStyles((c) => ({
  // Absolute rather than `flex: 1`: in a `Modal` (iOS) either fills the
  // window, but in the root overlay (Android) the sheet is a sibling of the
  // navigator and has to sit over it.
  // zIndex: the dev banner and the PR preview pill are siblings of the root
  // overlay with zIndex 9999, and would otherwise draw over the editor and
  // take taps meant for its Close bar.
  overlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: "flex-end",
    zIndex: OVERLAY_Z_INDEX,
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    // Opaque: the dimming is `backdropOpacity`, driven off the sheet's own
    // position. Leaving the alpha here too would multiply the two. So this
    // is not the `scrim` token, which carries its own alpha. Light keeps
    // gray-900, which at that opacity is the light scrim; dark uses black.
    backgroundColor: c.backdrop,
  },
  // Kept in step with SHEET_HEIGHT_RATIO, which is what the slide is measured
  // against — a sheet taller than its travel never fully leaves the screen.
  ghRoot: { height: `${SHEET_HEIGHT_RATIO * 100}%` },
  keyboardLift: { flex: 1 },
  sheet: {
    flex: 1,
    backgroundColor: c.surfaceRaised,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    overflow: "hidden",
  },
  grabberWrap: { paddingVertical: 12, alignItems: "center" },
  grabber: {
    width: 40,
    height: 5,
    borderRadius: 3,
    backgroundColor: c.borderStrong,
  },
  sheetContent: { flex: 1, backgroundColor: c.surfaceRaised },
  drillLayer: { flex: 1 },

  menuBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
  projectField: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: c.surfaceMuted,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  projectFieldChevron: { fontSize: 12, color: c.textFaint },
  // ── Project banner ────────────────────────────────────
  // The cover is drawn in the project's own colour in both schemes, so the
  // white text and the black and white washes on it stay literal.
  priorityStripe: { height: 4, width: "100%" },
  // `space-between` with both rows in flow, rather than an absolute top row
  // over a bottom-aligned one: at 84px those two overlapped, and the save
  // caption came out with the project pill drawn through it.
  cover: { height: 96, overflow: "hidden", justifyContent: "space-between" },
  // Horizontal bands standing in for a gradient — see TaskCover for why this
  // isn't expo-linear-gradient.
  coverBandRow: { flex: 1, flexDirection: "row" },
  coverBand: { flex: 1, height: "100%" },
  coverBlob: {
    position: "absolute",
    backgroundColor: "rgba(255,255,255,0.13)",
  },
  // The mark is a box now rather than a glyph, so the type size moved to the
  // ProjectIcon call — a View style can't carry fontSize.
  coverMark: {
    position: "absolute",
    right: -12,
    top: 8,
    opacity: 0.28,
    transform: [{ rotate: "-10deg" }],
  },
  coverScrim: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: 46,
    backgroundColor: "rgba(0,0,0,0.18)",
  },
  coverTopRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingTop: 8,
    paddingLeft: 14,
    paddingRight: 10,
  },
  coverUndo: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "rgba(0,0,0,0.22)",
  },
  coverUndoText: { fontSize: 11.5, fontWeight: "700", color: "#fff" },
  coverBottomRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingBottom: 10,
  },
  coverPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    // Shrinks rather than pushing the priority chip off the edge: the chip is
    // a fixed handful of characters and the project name is the elastic one,
    // and it truncates legibly where the chip could not.
    flexShrink: 1,
    maxWidth: "62%",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: "rgba(0,0,0,0.24)",
  },
  coverPillDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: "#fff",
  },
  coverPillDotNone: {
    backgroundColor: "transparent",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.8)",
  },
  coverPillText: { fontSize: 12, fontWeight: "700", color: "#fff" },
  coverPriWord: {
    marginLeft: "auto",
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  // Medium and Low: the project pill's own treatment, so the chip reads on any
  // project colour and the rank is carried by the dot.
  coverPriWordQuiet: { backgroundColor: "rgba(0,0,0,0.25)" },
  coverPriWordDot: { width: 6, height: 6, borderRadius: 3 },
  coverPriWordText: {
    fontSize: 10.5,
    fontWeight: "800",
    letterSpacing: 0.4,
    color: "#fff",
  },
  menuDotOnCover: {
    width: 3.5,
    height: 3.5,
    borderRadius: 2,
    backgroundColor: "#fff",
  },
  statusTextOnCover: { color: "rgba(255,255,255,0.92)" },
  whenBig: { fontSize: 23, fontWeight: "800", letterSpacing: -0.6 },
  metaFieldsRow: { marginTop: 18, flexDirection: "row", gap: 10 },
  // Equal halves, so neither field's width tells you anything about the value
  // inside it.
  metaField: { flex: 1, gap: 6 },
  metaFieldValueMuted: { color: c.textFaint, fontWeight: "500" },

  menuRow: { paddingVertical: 12, paddingHorizontal: 4 },
  menuRowDestructive: { fontSize: 15, fontWeight: "600", color: c.danger },

  statusRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  statusDot: { width: 7, height: 7, borderRadius: 3.5 },
  // Colour is set per save phase at the call site.
  statusText: { fontSize: 12, fontWeight: "600" },

  body: { flex: 1 },
  bodyContent: { paddingHorizontal: 16, paddingBottom: 24 },

  inputWrap: { marginTop: 12 },
  // Top-aligned so the circle sits on the title's first line rather than
  // drifting to the middle when the title wraps.
  titleRow: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  titleCheckbox: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
    // Centres the circle against the title input's own first line
    // (1.5px border + 10px padding + half the 15px line).
    marginTop: 10,
  },
  titleCheckMark: { color: c.onAccent, fontSize: 13, fontWeight: "700" },
  titleInputFlex: { flex: 1 },
  titleInput: {
    borderWidth: 1.5,
    borderColor: c.accent,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: c.text,
    backgroundColor: c.surface,
    // Multiline, so height follows the text: one line looks exactly as it did
    // (minHeight), and it grows to roughly five lines before the box itself
    // starts scrolling rather than eating the rest of the sheet.
    minHeight: 44,
    maxHeight: 130,
    textAlignVertical: "top",
  },

  tagRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
    marginTop: 8,
  },
  tagChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    backgroundColor: c.accentSoft,
    borderRadius: 5,
    paddingLeft: 8,
    paddingRight: 4,
    paddingVertical: 3,
  },
  tagChipEditing: {
    paddingRight: 8,
  },
  tagChipLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: c.accentText,
  },
  tagChipRemove: {
    width: 16,
    height: 16,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 3,
  },
  tagChipRemoveText: {
    fontSize: 14,
    color: c.accent,
    fontWeight: "600",
    lineHeight: 14,
  },
  tagChipInput: {
    minWidth: 50,
    fontSize: 11,
    fontWeight: "700",
    color: c.accentText,
    padding: 0,
  },
  tagAddChip: {
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: c.borderStrong,
    borderRadius: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  tagAddChipText: {
    fontSize: 11,
    fontWeight: "600",
    color: c.textFaint,
  },

  rowHead: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "baseline",
    gap: 10,
    marginBottom: 8,
  },
  sectionLabel: {
    fontSize: 10,
    fontWeight: "700",
    color: c.textFaint,
    textTransform: "uppercase",
    letterSpacing: 1,
  },
  sectionValue: {
    fontSize: 13,
    fontWeight: "700",
    color: c.text,
  },
  sectionValueHint: {
    fontSize: 12,
    fontWeight: "500",
    color: c.textFaint,
  },
  sectionValueTime: {
    fontSize: 12,
    fontWeight: "700",
    color: c.accentText,
  },


  subtaskCard: {
    backgroundColor: c.surfaceMuted,
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  subtaskRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 6,
  },
  subtaskCheck: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: c.borderStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  subtaskCheckDone: {
    backgroundColor: c.accentFill,
    borderColor: c.accentFill,
  },
  subtaskCheckGhost: { borderStyle: "dashed" },
  subtaskCheckMark: { color: c.onAccent, fontSize: 11, fontWeight: "700" },
  subtaskTitle: {
    flex: 1,
    fontSize: 14,
    color: c.text,
  },
  subtaskTitleDone: {
    color: c.textFaint,
    textDecorationLine: "line-through",
  },
  subtaskDelete: {
    width: 24,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 6,
  },
  subtaskTitleBtn: { flex: 1 },
  subtaskChevron: { fontSize: 18, color: c.borderStrong, lineHeight: 18 },
  subtaskDeleteText: { fontSize: 16, color: c.textFaint, lineHeight: 18 },
  parentCrumb: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 18,
    paddingTop: 10,
  },
  parentCrumbArrow: { fontSize: 15, color: c.accent, fontWeight: "700" },
  parentCrumbText: {
    flexShrink: 1,
    fontSize: 13,
    color: c.accent,
    fontWeight: "600",
  },
  subtaskInput: {
    flex: 1,
    fontSize: 14,
    color: c.text,
    padding: 0,
  },
  subtaskAddRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 6,
  },
  subtaskAddPlus: { fontSize: 12, color: c.textFaint, lineHeight: 13 },
  subtaskAddText: { fontSize: 13, fontWeight: "600", color: c.textMuted },

  calHeader: { flexDirection: "row", gap: 3, marginBottom: 4 },
  colHead: {
    flex: 1,
    textAlign: "center",
    fontSize: 9,
    fontWeight: "700",
    color: c.textFaint,
    textTransform: "uppercase",
    letterSpacing: 0.6,
    paddingBottom: 4,
  },
  colHeadWeekend: { color: c.textMuted },

  monthNav: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  monthNavBtn: {
    width: 34,
    height: 30,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.fill,
  },
  monthNavArrow: { fontSize: 20, color: c.accentText, lineHeight: 22, fontWeight: "700" },
  monthTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: c.text,
  },

  calGrid: {
    gap: 3,
  },
  calWeekRow: {
    flexDirection: "row",
    gap: 3,
  },
  cell: {
    flex: 1,
    aspectRatio: 0.77, // taller than wide so dots can wrap to 2 rows
    borderRadius: 7,
    borderWidth: 1.5,
    paddingTop: 6,
    paddingBottom: 4,
    paddingHorizontal: 2,
    alignItems: "center",
    overflow: "hidden",
  },
  // Month grid packs 6 rows, so cells go square and shed the caption row.
  cellDense: {
    aspectRatio: 1,
    paddingTop: 4,
    paddingBottom: 3,
  },
  todayDot: {
    position: "absolute",
    top: 3,
    width: 3,
    height: 3,
    borderRadius: 1.5,
    backgroundColor: c.accent,
  },
  // Clips one row's window onto the span the band travels along.
  waveClip: {
    position: "absolute",
    top: 0,
    left: 0,
    borderRadius: 7,
    overflow: "hidden",
  },
  waveBand: {
    position: "absolute",
    top: 0,
    bottom: 0,
    flexDirection: "row",
  },
  cellNum: { fontSize: 13, fontWeight: "600", color: c.text, lineHeight: 14 },
  cellSub: { fontSize: 8, color: c.textFaint, marginTop: 1, lineHeight: 9 },
  dotsRow: {
    marginTop: "auto",
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    alignItems: "flex-end",
    gap: 1.5,
    width: "100%",
    minHeight: 12,
  },
  dotsRowDense: { minHeight: 6, gap: 1 },
  dot: { height: 4, borderRadius: 2 },
  dotEvent: {
    height: 4,
    borderRadius: 2,
    borderWidth: 1.25,
    borderColor: c.textFaint,
    backgroundColor: "transparent",
  },

  altRow: {
    flexDirection: "row",
    gap: 5,
    marginTop: 10,
    flexWrap: "wrap",
  },
  expandChip: {
    flexBasis: "100%",
    backgroundColor: c.accentSoft,
    borderRadius: 7,
    paddingVertical: 7,
    alignItems: "center",
  },
  expandChipText: { color: c.accentText, fontSize: 12, fontWeight: "600" },
  monthChip: {
    flex: 1,
    backgroundColor: c.accentSoft,
    borderRadius: 7,
    paddingVertical: 7,
    alignItems: "center",
    justifyContent: "center",
  },
  monthChipText: { color: c.accentText, fontSize: 11, fontWeight: "700" },

  // Sits inside the calendar's action row, so it is a flex child of it rather
  // than a row of its own.
  timeFieldRow: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  timeField: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    backgroundColor: c.surfaceMuted,
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 7,
  },
  timeFieldActive: { backgroundColor: c.accentSoft },
  timeFieldIcon: { fontSize: 11 },
  timeFieldText: {
    fontSize: 11,
    fontWeight: "700",
    color: c.accentText,
  },
  timeFieldTextMuted: { color: c.textMuted, fontWeight: "500" },
  timeClearBtn: {
    width: 22,
    height: 22,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.fill,
  },
  timeClearBtnText: { fontSize: 15, color: c.textTertiary, lineHeight: 17 },

  timeSlotRow: {
    height: 42, // TIME_SLOT_ROW_H — keep in sync so scroll centering lands
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    borderRadius: 10,
  },
  timeSlotRowAnchor: { backgroundColor: c.accentSoft },
  timeSlotRowSelected: { backgroundColor: c.accentFill },
  timeSlotText: { fontSize: 14, fontWeight: "500", color: c.textSecondary },
  timeSlotTextSelected: { color: c.onAccent, fontWeight: "700" },
  timeSlotNow: {
    fontSize: 9,
    fontWeight: "700",
    color: c.accent,
    letterSpacing: 1,
  },
  timeSheetClear: {
    marginTop: 8,
    paddingVertical: 8,
    alignItems: "center",
    borderRadius: 8,
  },
  timeSheetClearText: { fontSize: 13, fontWeight: "600", color: c.danger },

  repeatToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    alignSelf: "flex-start",
    paddingVertical: 4,
  },
  repeatToggleText: { fontSize: 12, fontWeight: "600", color: c.textFaint },
  repeatToggleChevron: { fontSize: 11, color: c.textFaint },

  repeatRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  repeatChip: {
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 8,
    paddingVertical: 7,
    paddingHorizontal: 12,
  },
  repeatChipActive: {
    backgroundColor: c.accentSoft,
    borderColor: c.accentBorder,
  },
  repeatChipText: { fontSize: 12, color: c.textSecondary, fontWeight: "600" },
  repeatChipTextActive: { color: c.accentText, fontWeight: "700" },

  projectFieldDot: { width: 12, height: 12, borderRadius: 6 },
  projectFieldText: {
    flex: 1,
    fontSize: 14,
    fontWeight: "600",
    color: c.text,
  },
  // BottomSheet draws the grabber, the background and the bottom padding.
  pickerSheet: { paddingHorizontal: 16 },
  pickerTitle: {
    fontSize: 11,
    fontWeight: "700",
    color: c.textFaint,
    textTransform: "uppercase",
    letterSpacing: 1,
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  pickerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderRadius: 10,
  },
  pickerRowSelected: {
    backgroundColor: c.accentSoft,
  },
  pickerDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  pickerCode: {
    width: 32,
    fontSize: 11,
    fontWeight: "700",
    color: c.textMuted,
    textTransform: "uppercase",
    letterSpacing: 0.6,
  },
  pickerLabel: {
    flex: 1,
    fontSize: 14,
    fontWeight: "500",
    color: c.text,
  },
  pickerCheck: {
    fontSize: 14,
    fontWeight: "700",
    color: c.accentText,
  },

  notesInput: {
    backgroundColor: c.surfaceMuted,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    color: c.textSecondary,
    minHeight: 60,
  },
  notesCounter: {
    marginTop: 4,
    textAlign: "right",
    fontSize: 11,
    color: c.textFaint,
  },
  notesCounterFull: {
    color: c.warning,
    fontWeight: "500",
  },
  // Tints whichever notes box is showing, so the eye lands on the field the
  // banner up top is talking about.
  notesInputError: {
    borderWidth: 1,
    borderColor: c.warningBorder,
  },
  notesError: {
    marginTop: 4,
    fontSize: 11,
    fontWeight: "500",
    color: c.warning,
  },
  saveErrorBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: c.warningSoft,
    borderBottomWidth: 1,
    borderBottomColor: c.warningBorder,
  },
  saveErrorText: {
    flex: 1,
    fontSize: 12,
    color: c.warningStrong,
  },
  saveErrorRetry: {
    borderWidth: 1,
    borderColor: c.warningBorder,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  saveErrorRetryText: {
    fontSize: 11,
    fontWeight: "600",
    color: c.warningStrong,
  },
  // Same box as notesInput for the read view — the font lives on the Text
  // inside it, since a View can't carry text styles.
  notesBox: {
    backgroundColor: c.surfaceMuted,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 60,
  },
  notesText: {
    fontSize: 14,
    color: c.textSecondary,
  },

  bottomBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 22,
    borderTopWidth: 1,
    // `fill`, not `border`: this divider is lighter than a card edge.
    borderTopColor: c.fill,
  },
  closeBarBtn: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceRaised,
  },
  closeBarBtnLabel: { fontSize: 15, fontWeight: "700", color: c.textTertiary },
}));
