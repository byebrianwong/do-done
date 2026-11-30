/**
 * The When / Priority / Project / Estimate fields shared by every mobile
 * quick-add surface — the `dodone://quick-add` modal, where every list
 * screen's plus button lands, and the home-screen widget (QuickAddComposer).
 * Mirrors the web `QuickAddChipRow`, so a task captured on either platform can
 * be scheduled, prioritised, filed and estimated without opening the full
 * editor.
 *
 * Three pieces, kept separate because the popovers have to render *above* the
 * card while the chips live *inside* it:
 *
 *  - {@link useQuickAddFields} — the state (chips + typed `#tags`), the merge
 *    with the natural-language parse, and reset.
 *  - {@link QuickAddChipRow} — the tappable chips, placed inside the card.
 *  - {@link QuickAddPickers} — the popovers + the full month grid, placed
 *    above the card in the same view hierarchy.
 *
 * The options render as inline popovers in the *same window*, never as a
 * `Modal`: on Android a Modal opens a new window, which drops the IME and
 * collapses the composer back down. Only the full month calendar — too tall to
 * float over the keyboard — takes over the screen, and the host hands focus
 * back to its input when it closes.
 *
 * Nothing here may call a TanStack Query hook, and nothing here may reach for
 * the API directly: the widget mounts its own React root with no
 * QueryClientProvider (see lib/task-queries.ts). Both the project list and the
 * "create a project" action are handed in by the host, which is the only piece
 * that knows whether there's a query cache behind it to keep in step.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  ScrollView,
  StyleSheet,
  BackHandler,
  TextInput,
  ActivityIndicator,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Animated, {
  FadeIn,
  FadeOut,
  LinearTransition,
} from 'react-native-reanimated';
import { parseTaskInput } from '@do-done/task-engine';
import { QUICK_ADD_LAYOUT_MS } from '@/lib/quick-add-motion';
import {
  COMPACT_PROJECT_COLORS,
  PRIORITY_CONFIG,
  NO_SUGGESTIONS,
  QUICK_SCHEDULE,
  classifyShortcutToken,
  emptySuggestionIndex,
  explainSuggestion,
  extractTitleShortcuts,
  formatScheduleHint,
  projectIconText,
  resolveQuickSchedule,
  suggestFacets,
  suggestedDayLabel,
  type CreateTaskInput,
  type FacetSuggestions,
  type Project,
  type SuggestionIndex,
  type TaskPriority,
} from '@do-done/shared';
import {
  PickerSheet,
  ScheduleCalendar,
  PRIORITY_PICKER_OPTIONS,
  ESTIMATE_PICKER_OPTIONS,
  PRIORITY_COLORS,
  shortDateLabel,
} from './TaskEditModalV2';
import { QuickScheduleIcon } from './PhosphorIcon';

/** Stands in for a history that has not loaded, so the urgency words still work. */
const EMPTY_INDEX = emptySuggestionIndex();

/** Which chip's popover is open, if any. */
export type QuickAddMenu = 'scheduled' | 'priority' | 'project' | 'estimate' | null;

type ChipKey = Exclude<QuickAddMenu, null>;

interface MenuItem {
  key: string;
  label: string;
  /** Muted right-hand annotation, e.g. the concrete date behind "Tomorrow". */
  hint?: string;
  icon: keyof typeof Ionicons.glyphMap;
  /**
   * A Phosphor name drawn instead of `icon`, for the schedule rows.
   *
   * Ionicons is the icon language for mobile chrome and stays so for priority,
   * estimate and project. The five schedule options are the exception because
   * web draws them too, from the same `QUICK_SCHEDULE` entries — and Ionicons
   * has neither a sunrise nor a couch, so keeping them here would have meant
   * one control with a different glyph set per platform. `icon` is still
   * required so a row always has something to fall back to on an install whose
   * native build predates `react-native-svg`.
   */
  phosphor?: string;
  color?: string;
  selected?: boolean;
}

const POPOVER_WIDTH = 252;

/**
 * What the hosting surface implies about the task before the user touches it.
 * Each seeded facet arrives already showing in its chip — the surface's guess
 * is a visible default, not a hidden one — and a typed value or a tapped chip
 * replaces it. A screen only seeds an axis it genuinely is: the project screen
 * its project, Today its date. Status is not seeded here; see `defaultStatus`
 * on the hosts.
 */
export interface QuickAddSeed {
  /** Pre-file into this project (the project detail screen). */
  projectId?: string | null;
  /** Pre-schedule for this day (the Today screen). */
  scheduledDate?: string | null;
}

export function durationLabel(minutes: number | null): string {
  if (!minutes) return 'Estimate';
  return minutes >= 60 ? `${Math.round(minutes / 60)}h` : `${minutes}m`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export interface QuickAddFields {
  tags: string[];
  priority: TaskPriority | null;
  scheduledDate: string | null;
  duration: number | null;
  projectId: string | null;
  /**
   * The list the Project chip renders and a typed `#name` matches against: the
   * host's projects plus anything created from the chip since. Undefined on a
   * surface that can't supply one, which is what hides the chip.
   */
  projects?: Project[];
  /** Fold a just-created project into {@link projects} without a refetch. */
  addProject: (project: Project) => void;
  setPriority: (p: TaskPriority | null) => void;
  setScheduledDate: (d: string | null) => void;
  setDuration: (m: number | null) => void;
  setProjectId: (id: string | null) => void;
  /**
   * Add what the "+ tag" field was given — classified exactly as the same word
   * typed as a `#token` in the title would be, so a project name fills the
   * Project chip and only a word that names nothing becomes a tag.
   */
  addTag: (token: string) => void;
  removeTag: (tag: string) => void;
  /**
   * Pull `#token` shortcuts out of the title as they're typed (same behavior as
   * the detailed editor) and return the text to keep. `#p1`…`#p4` set the
   * priority, `#xs`…`#xxl` the estimate, a token naming one of the `projects`
   * passed to the hook files it there; anything else becomes a tag.
   *
   * Pass `flushTrailing` from blur/submit, where end-of-input terminates the
   * last token — otherwise a trailing `#xs` never lands anywhere.
   */
  absorbTags: (value: string, flushTrailing?: boolean) => string;
  menu: QuickAddMenu;
  setMenu: (menu: QuickAddMenu) => void;
  toggleMenu: (menu: ChipKey) => void;
  /** onLayout handler recording where a chip sits, so its popover lines up. */
  anchorFor: (chip: ChipKey) => (e: LayoutChangeEvent) => void;
  anchors: Record<ChipKey, number>;
  /** Left inset of the chip row inside the card (its parent's padding). */
  rowOffset: number;
  setRowOffset: (x: number) => void;
  calendarOpen: boolean;
  setCalendarOpen: (open: boolean) => void;
  /**
   * What the user's own past tasks say about the title typed so far — offered,
   * never applied. Takes the title because this hook doesn't hold it; the host
   * does, exactly as {@link buildInput} and {@link absorbTags} already work.
   *
   * A facet the chips already carry comes back null: it has been answered by
   * someone with a better claim than the history.
   */
  suggestionsFor: (title: string) => FacetSuggestions;
  /** The history `suggestionsFor` scores against, so a caller can memoise on it. */
  suggestionIndex: SuggestionIndex | undefined;
  /** True once the user has chosen anything — keeps a surface expanded. */
  anySet: boolean;
  /** Back to the seed: what a surface does after a successful create. */
  reset: () => void;
  /**
   * Merge the typed text's parse with the chips into a `CreateTaskInput`.
   * Explicit chip selections win over parsed syntax, since picking a chip is a
   * deliberate act (matches the web `applyOverride` precedence).
   */
  buildInput: (
    raw: string,
    opts?: {
      status?: 'inbox' | 'not_started';
      /**
       * Body text the typed line can't express. Only dictation produces one
       * today: a spoken task longer than a title keeps its remainder here
       * rather than being truncated away.
       */
      description?: string;
    }
  ) => CreateTaskInput;
}

/**
 * @param hostProjects  The user's projects, so a typed `#name` files the task
 *   there instead of tagging it. Omit and the Project chip hides and every
 *   `#token` stays a tag — which is what a surface still loading its list
 *   looks like for the first frame, not a permanent state of any surface.
 * @param suggestionIndex  The counted task history quick-add guesses from,
 *   handed in for the same reason `hostProjects` is: this module cannot reach
 *   for the API or a query hook, because the widget root has no
 *   QueryClientProvider. Omit and nothing is ever suggested.
 */
export function useQuickAddFields(
  seed: QuickAddSeed = {},
  hostProjects?: Project[],
  suggestionIndex?: SuggestionIndex
): QuickAddFields {
  const seedProjectId = seed.projectId ?? null;
  const seedScheduledDate = seed.scheduledDate ?? null;

  // Projects created from the chip. Merged over the host's list rather than
  // replacing it, and deduped by id, because a query-backed host refetches and
  // will hand the same project back a moment later.
  const [createdProjects, setCreatedProjects] = useState<Project[]>([]);
  const projects = useMemo(() => {
    if (!hostProjects || !createdProjects.length) return hostProjects;
    const seen = new Set(hostProjects.map((p) => p.id));
    return [...hostProjects, ...createdProjects.filter((p) => !seen.has(p.id))];
  }, [hostProjects, createdProjects]);

  const [tags, setTags] = useState<string[]>([]);
  const [priority, setPriority] = useState<TaskPriority | null>(null);
  const [scheduledDate, setScheduledDate] = useState<string | null>(
    seedScheduledDate
  );
  const [duration, setDuration] = useState<number | null>(null);
  const [projectId, setProjectId] = useState<string | null>(seedProjectId);

  // Follow the host's context when it changes — the day rolling over under a
  // screen left open all night is the case this exists for — but never over the
  // top of a value the user chose themselves.
  const lastSeed = useRef({
    projectId: seedProjectId,
    scheduledDate: seedScheduledDate,
  });
  useEffect(() => {
    const prev = lastSeed.current;
    if (
      prev.projectId === seedProjectId &&
      prev.scheduledDate === seedScheduledDate
    )
      return;
    lastSeed.current = {
      projectId: seedProjectId,
      scheduledDate: seedScheduledDate,
    };
    setProjectId((cur) => (cur === prev.projectId ? seedProjectId : cur));
    setScheduledDate((cur) =>
      cur === prev.scheduledDate ? seedScheduledDate : cur
    );
  }, [seedProjectId, seedScheduledDate]);

  const [menu, setMenu] = useState<QuickAddMenu>(null);
  const [anchors, setAnchors] = useState<Record<ChipKey, number>>({
    scheduled: 0,
    priority: 0,
    project: 0,
    estimate: 0,
  });
  const [rowOffset, setRowOffset] = useState(0);
  /** The full month grid — the one picker too tall to float over the keyboard. */
  const [calendarOpen, setCalendarOpen] = useState(false);

  // Back closes an open popover instead of tearing down the whole surface —
  // the hosts' back handling only takes over once nothing is layered on top.
  useEffect(() => {
    if (menu === null) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setMenu(null);
      return true;
    });
    return () => sub.remove();
  }, [menu]);

  const anchorFor = (chip: ChipKey) => (e: LayoutChangeEvent) => {
    const { x } = e.nativeEvent.layout;
    setAnchors((prev) => (prev[chip] === x ? prev : { ...prev, [chip]: x }));
  };

  const toggleMenu = (next: ChipKey) =>
    setMenu((current) => (current === next ? null : next));

  const addProject = (project: Project) =>
    setCreatedProjects((prev) =>
      prev.some((p) => p.id === project.id) ? prev : [...prev, project]
    );

  /**
   * "+ tag" reads its token the same way the title absorber reads a typed
   * `#token` — so `personal` fills the Project chip when a Personal project
   * exists, instead of becoming a tag spelling its name.
   */
  const addTag = (token: string) => {
    const classified = classifyShortcutToken(token, projects);
    switch (classified.kind) {
      case 'estimate':
        setDuration(classified.durationMinutes);
        return;
      case 'priority':
        setPriority(classified.priority);
        return;
      case 'project':
        setProjectId(classified.projectId);
        return;
      default:
        setTags((prev) =>
          prev.includes(classified.tag) ? prev : [...prev, classified.tag]
        );
    }
  };
  const removeTag = (tag: string) =>
    setTags((prev) => prev.filter((t) => t !== tag));

  const absorbTags = (value: string, flushTrailing = false): string => {
    const {
      stripped,
      tags: extracted,
      priority: extractedPriority,
      durationMinutes: extractedDuration,
      projectId: extractedProjectId,
    } = extractTitleShortcuts(value, flushTrailing, projects);
    if (
      extracted.length === 0 &&
      extractedPriority === undefined &&
      extractedDuration === undefined &&
      extractedProjectId === undefined
    ) {
      return value;
    }
    if (extracted.length > 0) {
      setTags((prev) => {
        const seen = new Set(prev);
        const fresh = extracted.filter((t) => !seen.has(t));
        return fresh.length ? [...prev, ...fresh] : prev;
      });
    }
    // A typed token fills the chip the same way tapping the chip would.
    if (extractedPriority) setPriority(extractedPriority);
    if (extractedDuration) setDuration(extractedDuration);
    if (extractedProjectId) setProjectId(extractedProjectId);
    return stripped;
  };

  /** Back to the host's context, so the next task lands where this one did. */
  const reset = () => {
    setTags([]);
    setPriority(null);
    setScheduledDate(seedScheduledDate);
    setDuration(null);
    setProjectId(seedProjectId);
    setMenu(null);
  };

  const buildInput: QuickAddFields['buildInput'] = (raw, opts = {}) => {
    const trimmed = raw.trim();
    const parsed = parseTaskInput(trimmed, undefined, { projects });
    const mergedTags = Array.from(new Set([...tags, ...(parsed.tags ?? [])]));
    const finalPriority = priority ?? parsed.priority ?? undefined;
    const finalDuration = duration ?? parsed.duration_minutes ?? undefined;
    // A chip the user set wins over the typed text; a chip still holding the
    // *screen's* guess loses to it — typing "friday" on Today means Friday, and
    // "#home" on the Groceries screen means Home. Same rule as web's
    // buildCreateInput.
    const finalScheduledDate =
      (scheduledDate !== seedScheduledDate
        ? scheduledDate
        : parsed.scheduled_date ?? scheduledDate) ?? undefined;
    // The chip already carries anything the absorber pulled out of the text;
    // the parse is what catches a trailing `#name` typed without a space after.
    const finalProjectId =
      (projectId !== seedProjectId
        ? projectId
        : parsed.project_id ?? projectId) ?? undefined;

    return {
      title: parsed.title || trimmed,
      ...(opts.status && { status: opts.status }),
      ...(opts.description?.trim() && { description: opts.description.trim() }),
      ...(finalProjectId && { project_id: finalProjectId }),
      ...(finalPriority && { priority: finalPriority }),
      ...(finalScheduledDate && { scheduled_date: finalScheduledDate }),
      // Only meaningful alongside a date, which `finalScheduledDate` guarantees
      // whenever the parser produced a time.
      ...(parsed.scheduled_time && { scheduled_time: parsed.scheduled_time }),
      ...(parsed.deadline_date && { deadline_date: parsed.deadline_date }),
      ...(parsed.deadline_time && { deadline_time: parsed.deadline_time }),
      ...(finalDuration && { duration_minutes: finalDuration }),
      ...(mergedTags.length > 0 && { tags: mergedTags }),
      ...(parsed.recurrence_rule && {
        recurrence_rule: parsed.recurrence_rule,
      }),
    };
  };

  /**
   * Scored against the title the parser produces. `absorbTags` has already
   * stripped every `#token`, but a date word ("friday") is still in the text,
   * and it has to come out for two reasons: it would be fed in as a word, and
   * it is an answer to the date question that the Date chip does not show
   * until submit. So a typed date also suppresses the date suggestion.
   *
   * The urgency words ("urgent", "asap") work without a history, so this runs
   * even before the index has loaded.
   */
  const suggestionsFor = (title: string): FacetSuggestions => {
    if (!title.trim()) return NO_SUGGESTIONS;
    const parsed = parseTaskInput(title.trim(), undefined, { projects });
    const scored = suggestFacets(
      parsed.title || title,
      suggestionIndex ?? EMPTY_INDEX,
      { projectIds: projects?.map((p) => p.id) }
    );
    return {
      project_id: projectId == null ? scored.project_id : null,
      duration_minutes: duration == null ? scored.duration_minutes : null,
      priority: priority == null && !parsed.priority ? scored.priority : null,
      scheduled_date:
        scheduledDate == null && !parsed.scheduled_date
          ? scored.scheduled_date
          : null,
    };
  };

  // What the *user* has set, not what the chips show: a seeded chip must not
  // hold its surface open forever.
  const anySet =
    priority !== null ||
    duration !== null ||
    tags.length > 0 ||
    scheduledDate !== seedScheduledDate ||
    projectId !== seedProjectId;

  return {
    tags,
    priority,
    scheduledDate,
    duration,
    projectId,
    projects,
    addProject,
    setPriority,
    setScheduledDate,
    setDuration,
    setProjectId,
    addTag,
    removeTag,
    absorbTags,
    menu,
    setMenu,
    toggleMenu,
    anchorFor,
    anchors,
    // Recorded by QuickAddChipRow's onLayout; QuickAddPickers adds it to a
    // chip's own x to line the popover up with the chip that opened it.
    rowOffset,
    setRowOffset,
    calendarOpen,
    setCalendarOpen,
    suggestionsFor,
    suggestionIndex,
    anySet,
    reset,
    buildInput,
  };
}

/**
 * How a popover arrives and leaves. A fade, short enough that switching from
 * one chip's options to another's never reads as waiting. Reanimated's builders
 * skip the animation under Reduce Motion, so the popover lands as it did
 * before.
 */
const POPOVER_ENTERING = FadeIn.duration(140);
const POPOVER_EXITING = FadeOut.duration(100);

/**
 * A chip's options, floating directly above the card and anchored to the chip
 * that opened it. Lives in the composer's own view hierarchy so the text input
 * never loses focus, which is what this surface has to guarantee.
 */
function Popover({
  left,
  items,
  onSelect,
}: {
  left: number;
  items: MenuItem[];
  onSelect: (key: string) => void;
}) {
  return (
    <Animated.View
      style={[styles.popover, { marginLeft: left }]}
      entering={POPOVER_ENTERING}
      exiting={POPOVER_EXITING}
    >
      <ScrollView
        style={styles.popoverScroll}
        keyboardShouldPersistTaps="always"
        showsVerticalScrollIndicator={false}
      >
        {items.map((item) => (
          <Pressable
            key={item.key}
            onPress={() => onSelect(item.key)}
            style={({ pressed }) => [
              styles.menuRow,
              pressed && styles.menuRowPressed,
            ]}
          >
            {item.phosphor ? (
              <QuickScheduleIcon icon={item.phosphor} color={item.color ?? '#6b7280'} />
            ) : (
              <Ionicons name={item.icon} size={17} color={item.color ?? '#6b7280'} />
            )}
            <Text style={styles.menuLabel} numberOfLines={1}>
              {item.label}
            </Text>
            {item.hint ? <Text style={styles.menuHint}>{item.hint}</Text> : null}
            {item.selected ? (
              <Ionicons name="checkmark" size={16} color="#6366f1" />
            ) : null}
          </Pressable>
        ))}
      </ScrollView>
    </Animated.View>
  );
}

/**
 * Name + colour, in the Project popover's own footprint. Deliberately not the
 * app's `ProjectPickerSheet`: that's a `Modal`, which on Android opens a second
 * window and drops the IME — the one thing every surface here is built to
 * avoid. Filing a task under a project that doesn't exist yet is a capture
 * problem, so it has to be solvable without leaving capture.
 */
function NewProjectForm({
  left,
  onCancel,
  onSubmit,
}: {
  left: number;
  onCancel: () => void;
  /** Returns true once the project exists; false leaves the form up. */
  onSubmit: (name: string, color: string) => Promise<boolean>;
}) {
  const [name, setName] = useState('');
  const [color, setColor] = useState<string>(COMPACT_PROJECT_COLORS[0]);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    setFailed(false);
    const ok = await onSubmit(trimmed, color);
    setSaving(false);
    if (!ok) setFailed(true);
  };

  return (
    <Animated.View
      style={[styles.popover, styles.newProject, { marginLeft: left }]}
      entering={POPOVER_ENTERING}
      exiting={POPOVER_EXITING}
    >
      <TextInput
        style={styles.newProjectInput}
        value={name}
        onChangeText={setName}
        placeholder="Project name"
        placeholderTextColor="#9ca3af"
        autoFocus
        returnKeyType="done"
        blurOnSubmit={false}
        onSubmitEditing={submit}
        editable={!saving}
      />
      <View style={styles.swatchRow}>
        {COMPACT_PROJECT_COLORS.map((c) => (
          <Pressable
            key={c}
            onPress={() => setColor(c)}
            hitSlop={4}
            accessibilityRole="button"
            accessibilityLabel={`Colour ${c}`}
            style={[
              styles.swatch,
              { backgroundColor: c },
              c === color && styles.swatchSelected,
            ]}
          />
        ))}
      </View>
      {failed ? (
        <Text style={styles.newProjectError}>Couldn’t create that project.</Text>
      ) : null}
      <View style={styles.newProjectActions}>
        <Pressable onPress={onCancel} hitSlop={6}>
          <Text style={styles.newProjectCancel}>Cancel</Text>
        </Pressable>
        <Pressable
          onPress={submit}
          disabled={!name.trim() || saving}
          style={[
            styles.newProjectSubmit,
            (!name.trim() || saving) && styles.newProjectSubmitMuted,
          ]}
        >
          {saving ? (
            <ActivityIndicator size="small" color="#fff" />
          ) : (
            <Text style={styles.newProjectSubmitText}>Create</Text>
          )}
        </Pressable>
      </View>
    </Animated.View>
  );
}

/** A single chip: icon + label, tinted once the field carries a value. */
function Chip({
  icon,
  label,
  active,
  open,
  color,
  iconColor,
  onPress,
  onLayout,
  disabled = false,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  active: boolean;
  open: boolean;
  /** Drawn in its place but not tappable yet — see the Project chip below. */
  disabled?: boolean;
  /** Overrides the active tint for both icon and label (priority's own colour). */
  color?: string;
  /**
   * Tints only the icon, leaving the label on the standard active indigo — for
   * a project's colour, which is arbitrary and can read faint as body text.
   */
  iconColor?: string;
  onPress: () => void;
  onLayout: (e: LayoutChangeEvent) => void;
}) {
  const tint = active ? color ?? '#4338ca' : '#6b7280';
  return (
    <Pressable
      style={[
        styles.chip,
        active && styles.chipActive,
        open && styles.chipOpen,
        disabled && styles.chipPending,
      ]}
      onPress={onPress}
      onLayout={onLayout}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      accessibilityHint={disabled ? 'Loading projects' : undefined}
      hitSlop={4}
    >
      <Ionicons name={icon} size={15} color={active ? iconColor ?? tint : tint} />
      <Text
        style={[styles.chipText, active && { color: tint, fontWeight: '700' }]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * The chip row itself. Goes inside the card, under the title input.
 *
 * The Project chip is drawn from the first frame, dimmed and inert until
 * `fields.projects` has a list to show. Both hosts load that list after the
 * composer is already up, and a chip that appeared on arrival pushed Estimate
 * sideways under the user's thumb.
 */
export function QuickAddChipRow({
  fields,
  style,
}: {
  fields: QuickAddFields;
  style?: StyleProp<ViewStyle>;
}) {
  const {
    priority,
    scheduledDate,
    duration,
    projectId,
    projects,
    menu,
    setRowOffset,
  } = fields;
  const project = projects?.find((p) => p.id === projectId) ?? null;

  return (
    <Animated.View
      style={[styles.chipRow, style]}
      onLayout={(e) => setRowOffset(e.nativeEvent.layout.x)}
      // Moves with the card when a row above it appears or goes.
      layout={LinearTransition.duration(QUICK_ADD_LAYOUT_MS)}
    >
      <Chip
        icon="calendar-outline"
        label={scheduledDate ? shortDateLabel(scheduledDate) : 'Date'}
        active={!!scheduledDate}
        open={menu === 'scheduled'}
        onPress={() => fields.toggleMenu('scheduled')}
        onLayout={fields.anchorFor('scheduled')}
      />
      <Chip
        icon="flag"
        label={priority ? PRIORITY_CONFIG[priority].label : 'Priority'}
        active={!!priority}
        open={menu === 'priority'}
        color={priority ? PRIORITY_COLORS[priority] : undefined}
        onPress={() => fields.toggleMenu('priority')}
        onLayout={fields.anchorFor('priority')}
      />
      <Chip
        icon="folder-outline"
        label={
          project
            ? `${projectIconText(project.icon)} ${project.name}`.trim()
            : 'Project'
        }
        active={!!project}
        open={menu === 'project'}
        iconColor={project?.color}
        // Undefined means still loading. A host whose read failed passes [],
        // so the chip never stays inert for the whole session.
        disabled={!projects}
        onPress={() => fields.toggleMenu('project')}
        onLayout={fields.anchorFor('project')}
      />
      <Chip
        icon="time-outline"
        label={durationLabel(duration)}
        active={!!duration}
        open={menu === 'estimate'}
        onPress={() => fields.toggleMenu('estimate')}
        onLayout={fields.anchorFor('estimate')}
      />
    </Animated.View>
  );
}

/**
 * The app's guesses at a facet the user hasn't filled in, from their own past
 * tasks. Sits directly above the chip row and renders nothing when there is
 * nothing to offer, which is most of the time.
 *
 * Offered, never applied: tapping one calls the same setter the chip's own
 * picker does, so from that instant it is an ordinary explicit pick. An
 * ignored suggestion costs a glance; a silently applied one files the task
 * into a project the user never chose and will not think to look in.
 *
 * There is no Tab on a phone, so a tap is the whole interaction — no keyboard
 * accelerator to explain, and nothing competing with the IME for a key.
 */
export function QuickAddSuggestionRow({
  fields,
  title,
  style,
}: {
  fields: QuickAddFields;
  /** The composer's current text — the host holds it, so it comes in as a prop. */
  title: string;
  style?: StyleProp<ViewStyle>;
}) {
  // Scored once per change to what it reads, not on every render of the
  // composer: a recording re-renders it as the transcript lands.
  const {
    suggestionsFor,
    projectId,
    duration,
    priority: chipPriority,
    scheduledDate,
    projects,
    suggestionIndex,
  } = fields;
  const suggestions = useMemo(
    () => suggestionsFor(title),
    // `suggestionsFor` is rebuilt every render; these are what it reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [title, projectId, duration, chipPriority, scheduledDate, projects, suggestionIndex]
  );
  const project = suggestions.project_id
    ? fields.projects?.find((p) => p.id === suggestions.project_id!.value) ?? null
    : null;
  const minutes = suggestions.duration_minutes?.value ?? null;
  const priority = suggestions.priority?.value ?? null;
  const date = suggestions.scheduled_date;

  if (!project && minutes == null && !priority && !date) return null;

  const from = explainSuggestion;

  return (
    <Animated.View
      style={[styles.suggestRow, style]}
      entering={FadeIn.duration(160)}
      exiting={FadeOut.duration(120)}
      layout={LinearTransition.duration(QUICK_ADD_LAYOUT_MS)}
    >
      <Text style={styles.suggestLabel}>Suggested</Text>
      {project ? (
        <Pressable
          style={styles.suggestChip}
          onPress={() => fields.setProjectId(project.id)}
          accessibilityRole="button"
          accessibilityLabel={`File in ${project.name}`}
          accessibilityHint={from(suggestions.project_id!)}
          hitSlop={4}
        >
          <View
            style={[styles.suggestDot, { backgroundColor: project.color }]}
          />
          <Text style={styles.suggestChipText} numberOfLines={1}>
            {`${projectIconText(project.icon)} ${project.name}`.trim()}
          </Text>
        </Pressable>
      ) : null}
      {date ? (
        <Pressable
          style={styles.suggestChip}
          onPress={() => fields.setScheduledDate(date.value)}
          accessibilityRole="button"
          accessibilityLabel={`Schedule for ${suggestedDayLabel(date.value)}`}
          accessibilityHint={from(date)}
          hitSlop={4}
        >
          <Ionicons name="calendar-outline" size={13} color="#6b7280" />
          <Text style={styles.suggestChipText}>{suggestedDayLabel(date.value)}</Text>
        </Pressable>
      ) : null}
      {priority ? (
        <Pressable
          style={styles.suggestChip}
          onPress={() => fields.setPriority(priority)}
          accessibilityRole="button"
          accessibilityLabel={`Priority ${PRIORITY_CONFIG[priority].label}`}
          accessibilityHint={from(suggestions.priority!)}
          hitSlop={4}
        >
          <Ionicons name="flag" size={12} color={PRIORITY_COLORS[priority]} />
          <Text style={styles.suggestChipText}>{PRIORITY_CONFIG[priority].label}</Text>
        </Pressable>
      ) : null}
      {minutes != null ? (
        <Pressable
          style={styles.suggestChip}
          onPress={() => fields.setDuration(minutes)}
          accessibilityRole="button"
          accessibilityLabel={`Estimate ${durationLabel(minutes)}`}
          accessibilityHint={from(suggestions.duration_minutes!)}
          hitSlop={4}
        >
          <Ionicons name="time-outline" size={13} color="#6b7280" />
          <Text style={styles.suggestChipText}>{durationLabel(minutes)}</Text>
        </Pressable>
      ) : null}
    </Animated.View>
  );
}

/**
 * The open chip's options, plus the full month grid. Render this as a sibling
 * *above* the card, inside the same full-width container — it measures itself
 * to keep a popover from running off either edge.
 */
export function QuickAddPickers({
  fields,
  /**
   * Hand focus back to the host's title input. Fired by the two pickers that
   * take focus away from it — the month grid (a Modal, which takes the keyboard
   * with it) and the inline New project form (its own TextInput) — so the user
   * carries on typing the task where they left off.
   */
  onReturnFocus,
  onCreateProject,
}: {
  fields: QuickAddFields;
  onReturnFocus?: () => void;
  /**
   * Provision a project from inside the Project popover; returns it on success,
   * null on failure. Supplied by the host because only it knows what else has
   * to hear about the new project — a query cache to invalidate, or, on the
   * widget root, nothing at all. Omit and the "New project" row doesn't appear.
   */
  onCreateProject?: (name: string, color: string) => Promise<Project | null>;
}) {
  const { menu, scheduledDate, priority, duration, projectId, projects } = fields;
  const [width, setWidth] = useState(0);
  /** The Project popover's inline create form, when it's showing one. */
  const [creatingProject, setCreatingProject] = useState(false);

  // A popover that closes takes its create form with it, so reopening the chip
  // always lands on the list rather than on a half-typed name.
  useEffect(() => {
    if (menu !== 'project') setCreatingProject(false);
  }, [menu]);

  // Resolve the shortcuts once per render so the label, the hint and the
  // selected checkmark all agree on what "This weekend" means today.
  const quickDates = useMemo(
    () => QUICK_SCHEDULE.map((q) => ({ ...q, date: resolveQuickSchedule(q.key) })),
    []
  );

  // Keys are the shortcut names, not the dates they resolve to: on a Friday
  // "Today" and "This week" land on the same date, and duplicate keys would
  // collide.
  const scheduledItems: MenuItem[] = [
    ...quickDates.map((q) => ({
      key: q.key,
      label: q.label,
      hint: formatScheduleHint(q.date),
      icon: 'calendar-outline' as const,
      phosphor: q.icon,
      // Muted, not the indigo these five used to share. Indigo means *selected*
      // everywhere else in the app, and five identical indigo calendars said
      // nothing about which row was which anyway — the glyph does that now.
      color: '#6b7280',
      selected: scheduledDate === q.date,
    })),
    {
      key: 'custom',
      label: 'Pick a date…',
      icon: 'calendar-number-outline' as const,
      color: '#6b7280',
      // A date nothing in the shortcut list covers still shows as chosen here.
      selected: !!scheduledDate && !quickDates.some((q) => q.date === scheduledDate),
    },
    ...(scheduledDate
      ? [
          {
            key: 'none',
            label: 'No date',
            icon: 'close-circle-outline' as const,
            color: '#9ca3af',
          },
        ]
      : []),
  ];

  /**
   * The four ranks, and nothing else.
   *
   * There used to be a fifth row here, "No priority", offered once a rank was
   * picked. It set the draft field to null so the create omitted `priority` —
   * and `tasks.priority` is `not null default 'p4'`, so the task it made was a
   * P4, exactly like choosing Low two rows above. Two labels, one outcome, and
   * the one that got read named a state a task cannot be in: there is no null
   * priority and never has been.
   *
   * Re-tapping the selected row still clears the chip, which is the same
   * P4 by a different door — but that reads as undoing a choice rather than as
   * a fifth option on the list.
   */
  const priorityItems: MenuItem[] = PRIORITY_PICKER_OPTIONS.map((p) => ({
    key: p.value,
    label: p.label,
    hint: p.code,
    icon: 'flag' as const,
    color: PRIORITY_COLORS[p.value],
    selected: priority === p.value,
  }));

  const estimateItems: MenuItem[] = [
    ...ESTIMATE_PICKER_OPTIONS.map((b) => ({
      key: String(b.minutes),
      label: b.label,
      hint: b.code,
      icon: 'time-outline' as const,
      color: '#6366f1',
      selected: duration === b.minutes,
    })),
    ...(duration
      ? [
          {
            key: 'none',
            label: 'No estimate',
            icon: 'close-circle-outline' as const,
            color: '#9ca3af',
          },
        ]
      : []),
  ];

  const projectItems: MenuItem[] = [
    ...(projects ?? []).map((p) => ({
      key: p.id,
      label: `${projectIconText(p.icon)} ${p.name}`.trim(),
      icon: 'folder' as const,
      color: p.color,
      selected: projectId === p.id,
    })),
    ...(onCreateProject
      ? [
          {
            key: '__new',
            label: 'New project…',
            icon: 'add-circle-outline' as const,
            color: '#6366f1',
          },
        ]
      : []),
    ...(projectId
      ? [
          {
            key: 'none',
            label: 'No project',
            icon: 'close-circle-outline' as const,
            color: '#9ca3af',
          },
        ]
      : []),
  ];

  const selectScheduled = (key: string) => {
    fields.setMenu(null);
    if (key === 'custom') {
      fields.setCalendarOpen(true);
      return;
    }
    if (key === 'none') {
      fields.setScheduledDate(null);
      return;
    }
    fields.setScheduledDate(quickDates.find((q) => q.key === key)?.date ?? null);
  };

  const selectPriority = (key: string) => {
    // Picking the rank already on the draft clears the chip, so it is a toggle
    // as well as a picker. Clearing leaves the create with no `priority`, which
    // the column defaults to p4 — the same task Low would have made.
    fields.setPriority(key === priority ? null : (key as TaskPriority));
    fields.setMenu(null);
  };

  const selectEstimate = (key: string) => {
    fields.setDuration(key === 'none' ? null : parseInt(key, 10));
    fields.setMenu(null);
  };

  const selectProject = (key: string) => {
    if (key === '__new') {
      setCreatingProject(true);
      return;
    }
    fields.setProjectId(key === 'none' ? null : key);
    fields.setMenu(null);
  };

  /** Back to the project list. The form owned the focus; give it back. */
  const cancelNewProject = () => {
    setCreatingProject(false);
    onReturnFocus?.();
  };

  const submitNewProject = async (name: string, color: string) => {
    const created = await onCreateProject?.(name, color);
    if (!created) return false;
    // Into the local list first: the host may be refetching, and the chip has
    // to be able to name the project it is already showing as selected.
    fields.addProject(created);
    fields.setProjectId(created.id);
    setCreatingProject(false);
    fields.setMenu(null);
    onReturnFocus?.();
    return true;
  };

  // The month grid is a Modal, so it took the keyboard with it. Focus goes
  // back once the sheet has slid away (`onClosed` below). The sheet's window
  // now stays up for its exit, and a field behind a window that holds focus is
  // not where the keyboard goes. Untested on a device.
  const closeCalendar = () => {
    fields.setCalendarOpen(false);
  };

  const anchorLeft = (chip: ChipKey) =>
    width
      ? clamp(
          fields.rowOffset + fields.anchors[chip],
          0,
          Math.max(width - POPOVER_WIDTH, 0)
        )
      : fields.rowOffset;

  return (
    <View
      style={styles.pickerHost}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      pointerEvents="box-none"
    >
      {menu === 'scheduled' && (
        <Popover
          left={anchorLeft('scheduled')}
          items={scheduledItems}
          onSelect={selectScheduled}
        />
      )}
      {menu === 'priority' && (
        <Popover
          left={anchorLeft('priority')}
          items={priorityItems}
          onSelect={selectPriority}
        />
      )}
      {menu === 'project' &&
        (creatingProject ? (
          <NewProjectForm
            left={anchorLeft('project')}
            onCancel={cancelNewProject}
            onSubmit={submitNewProject}
          />
        ) : (
          <Popover
            left={anchorLeft('project')}
            items={projectItems}
            onSelect={selectProject}
          />
        ))}
      {menu === 'estimate' && (
        <Popover
          left={anchorLeft('estimate')}
          items={estimateItems}
          onSelect={selectEstimate}
        />
      )}

      {/* Full month grid — the one picker that needs the whole screen. */}
      <PickerSheet
        visible={fields.calendarOpen}
        title="Date"
        options={[]}
        selectedKey=""
        onSelect={() => {}}
        onClose={closeCalendar}
        onClosed={onReturnFocus}
        header={
          <ScheduleCalendar
            scheduledDate={fields.scheduledDate}
            busyness={[]}
            onPickDate={(date) => {
              fields.setScheduledDate(date);
              closeCalendar();
            }}
          />
        }
      />
    </View>
  );
}

/**
 * Full-bleed catcher that closes an open popover on an outside tap — and only
 * the popover, so a host's own backdrop underneath still dismisses the whole
 * surface. Render it before the popovers so they stay on top.
 */
export function QuickAddMenuScrim({ fields }: { fields: QuickAddFields }) {
  if (fields.menu === null) return null;
  return (
    <Pressable
      style={StyleSheet.absoluteFill}
      onPress={() => fields.setMenu(null)}
    />
  );
}

const styles = StyleSheet.create({
  // Zero-height when nothing is open; still full width, which is what the
  // popovers clamp against.
  pickerHost: {
    alignSelf: 'stretch',
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
  },
  suggestRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
  },
  suggestLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#9ca3af',
  },
  // Dashed and unfilled, so it never reads as a chip that has been set — the
  // chips below it are the ones that say what the task will be.
  suggestChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 14,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#d1d5db',
    paddingVertical: 4,
    paddingHorizontal: 9,
    maxWidth: 180,
  },
  suggestDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    opacity: 0.75,
  },
  suggestChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#6b7280',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#f3f4f6',
    borderRadius: 18,
    paddingVertical: 7,
    paddingHorizontal: 12,
  },
  chipActive: {
    backgroundColor: '#eef2ff',
  },
  // The chip stays visibly "held down" while its popover is open, so the two
  // read as one control.
  chipOpen: {
    backgroundColor: '#e0e7ff',
  },
  // Holding the Project chip's place while the list loads.
  chipPending: {
    opacity: 0.45,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#6b7280',
  },
  popover: {
    alignSelf: 'flex-start',
    width: POPOVER_WIDTH,
    marginBottom: 8,
    backgroundColor: '#fff',
    borderRadius: 14,
    paddingVertical: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.18,
    shadowRadius: 16,
    elevation: 12,
  },
  popoverScroll: {
    // Tall enough for every menu we show, short enough to never crowd the card.
    maxHeight: 320,
  },
  newProject: {
    paddingHorizontal: 12,
    paddingBottom: 10,
    gap: 10,
  },
  newProjectInput: {
    fontSize: 15,
    color: '#111827',
    fontWeight: '500',
    borderBottomWidth: 1,
    borderBottomColor: '#e5e7eb',
    paddingVertical: 6,
  },
  swatchRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  swatch: {
    width: 20,
    height: 20,
    borderRadius: 10,
  },
  swatchSelected: {
    borderWidth: 2,
    borderColor: '#111827',
  },
  newProjectError: {
    fontSize: 12,
    color: '#dc2626',
    fontWeight: '500',
  },
  newProjectActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 14,
  },
  newProjectCancel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#6b7280',
  },
  newProjectSubmit: {
    minWidth: 66,
    alignItems: 'center',
    backgroundColor: '#6366f1',
    borderRadius: 10,
    paddingVertical: 7,
    paddingHorizontal: 14,
  },
  newProjectSubmitMuted: {
    backgroundColor: '#c7d2fe',
  },
  newProjectSubmitText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#fff',
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 11,
    paddingHorizontal: 14,
  },
  menuRowPressed: {
    backgroundColor: '#f3f4f6',
  },
  menuLabel: {
    flex: 1,
    fontSize: 15,
    color: '#111827',
    fontWeight: '500',
  },
  menuHint: {
    fontSize: 13,
    color: '#9ca3af',
    fontWeight: '500',
  },
});
