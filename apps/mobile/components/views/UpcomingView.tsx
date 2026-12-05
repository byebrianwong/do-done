import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import TaskItem from '@/components/TaskItem';
import { RowLift } from '@/components/RowLift';
import { useSectionTransitions } from '@/lib/use-section-transitions';
import { AgendaTitle } from '@/components/SwapTitle';
import { AgendaLayoutToggle } from '@/components/AgendaLayoutToggle';
import QuickAddButton from '@/components/QuickAddButton';
import TaskEditModalV2 from '@/components/TaskEditModalV2';
import DisplaySheet from '@/components/DisplaySheet';
import GroupedTaskList from '@/components/GroupedTaskList';
import {
  SectionCount,
  SectionHeaderButton,
  headerDayLabel,
  useSectionHeaderStyles,
} from '@/components/SectionHeader';
import { ListActionsMenu } from '@/components/ListActionsMenu';
import CalendarEventRow from '@/components/CalendarEventRow';
import CalendarEventsNotice from '@/components/CalendarEventsNotice';
import SectionedDraggableList, {
  type DraggableSection,
} from '@/components/SectionedDraggableList';
import {
  ListError,
  ListSkeleton,
  UpdatingBar,
} from '@/components/ListPlaceholder';
import { useListLoadState } from '@/lib/list-load-state';
import { useSectionOpenCounts } from '@/lib/section-counts';
import { leavesBySection } from '@/lib/row-leave';
import {
  invalidateTasks,
  moveTask,
  reorderTasks,
  useAllTasks,
  useProjects,
} from '@/lib/task-queries';
import { addDaysISO, useCalendarEvents, useLocalDay } from '@/lib/calendar-queries';
import { useRefreshOnFocus, usePullToRefresh } from '@/lib/query-client';
import { useScreenActive } from '@/lib/screen-activity';
import { useDisplayConfig } from '@/lib/use-display-config';
import { liftColor } from '@/lib/theme';
import { makeStyles, useColors, useLift } from '@/lib/use-theme';
import {
  addDaysLocalISO,
  OVERDUE_COLOR,
  filterByConfig,
  groupCalendarEventsByDay,
  isCollapsed,
  isManualSort,
  isOverdue,
  toggleCollapsed,
  todayLocalISO,
  type CalendarEvent,
  type Task,
  type UpdateTaskInput,
} from '@do-done/shared';

const HORIZON_DAYS = 14;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function effectiveDate(t: Task): string | null {
  return t.scheduled_date ?? t.deadline_date ?? null;
}

/** Day sections are keyed by their YYYY-MM-DD; overdue/later/anytime aren't. */
function isDayKey(key: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(key);
}

// What dropping into a date section should do to a task's schedule. Every
// section maps to a concrete date (or clears it) — no soft buckets.
function sectionTarget(key: string): UpdateTaskInput {
  if (key === 'overdue') return { scheduled_date: todayLocalISO() };
  if (key === 'anytime') return { scheduled_date: null };
  // "Later" = beyond the horizon; drop lands on the first day past it.
  if (key === 'later') return { scheduled_date: addDaysLocalISO(HORIZON_DAYS + 1) };
  return { scheduled_date: key }; // a YYYY-MM-DD day
}

/**
 * Which section the curated layout puts a task in: 'overdue', a YYYY-MM-DD
 * day, 'later' or 'anytime'. Null for a finished task, which this layout never
 * shows. `buildSections` places rows with this, and the reschedule exit asks it
 * where a row would go, so the two cannot disagree.
 */
function upcomingSectionKey(t: Task, horizonEnd: string): string | null {
  if (t.status === 'done' || t.status === 'cancelled') return null;
  if (isOverdue(t)) return 'overdue';
  const d = effectiveDate(t);
  if (!d) return 'anytime';
  return d <= horizonEnd ? d : 'later';
}

// Build ordered date sections: Overdue → Today → Tomorrow → each dated day in
// the horizon → Later (beyond the horizon) → Anytime (undated). Days that only
// have calendar events (no tasks) still get a section so the events show.
function buildSections(tasks: Task[], eventDays: string[]): DraggableSection[] {
  const today = todayLocalISO();
  const tomorrow = addDaysLocalISO(1);
  const horizonEnd = addDaysLocalISO(HORIZON_DAYS);

  const overdue: Task[] = [];
  const byDate = new Map<string, Task[]>([
    [today, []],
    [tomorrow, []],
  ]);
  for (const d of eventDays) {
    if (d >= today && d <= horizonEnd && !byDate.has(d)) byDate.set(d, []);
  }
  const later: Task[] = [];
  const anytime: Task[] = [];

  const push = (k: string, t: Task) => {
    const a = byDate.get(k) ?? [];
    a.push(t);
    byDate.set(k, a);
  };

  for (const t of tasks) {
    const key = upcomingSectionKey(t, horizonEnd);
    if (key === null) continue;
    if (key === 'overdue') overdue.push(t);
    else if (key === 'later') later.push(t);
    else if (key === 'anytime') anytime.push(t);
    else push(key, t);
  }

  const out: DraggableSection[] = [];
  if (overdue.length) out.push({ key: 'overdue', title: 'Overdue', data: overdue });
  for (const k of [...byDate.keys()].sort()) {
    const title = k === today ? 'Today' : k === tomorrow ? 'Tomorrow' : headerDayLabel(k);
    out.push({ key: k, title, data: byDate.get(k)! });
  }
  if (later.length) out.push({ key: 'later', title: 'Later', data: later });
  if (anytime.length) out.push({ key: 'anytime', title: 'Anytime', data: anytime });
  return out;
}

/** Stable while events load, so the memoised header renderer keeps its identity. */
const NO_EVENTS: CalendarEvent[] = [];
/**
 * Stable while the tasks load. A `= []` default is a new array on every
 * render, and the sections built from it are handed to
 * `useSectionTransitions`, which updates state when they change.
 */
const NO_TASKS: Task[] = [];

export function UpcomingView() {
  // Off view, its lists go inactive rather than refetching on every write.
  // See lib/screen-activity.ts.
  const active = useScreenActive();
  const styles = useStyles();
  const sectionHeaderStyles = useSectionHeaderStyles();
  const c = useColors();
  const lift = useLift();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const tasksQuery = useAllTasks({ subscribed: active });
  const { data: tasks = NO_TASKS, refetch } = tasksQuery;
  const loadState = useListLoadState(tasksQuery);
  // Names and colours only. The counts query changes on every tick,
  // which would hand `applyDisplay` a new project list each time.
  const { data: projects } = useProjects();
  const [editing, setEditing] = useState<Task | null>(null);
  const [showDisplay, setShowDisplay] = useState(false);
  const { config, setConfig, reset, isDefault } = useDisplayConfig('upcoming');
  useRefreshOnFocus(tasksQuery);
  const { refreshing, onRefresh } = usePullToRefresh(refetch);

  const handlePress = useCallback((t: Task) => setEditing(t), []);

  const projectList = useMemo(
    () => (projects ?? []).map((p) => ({ id: p.id, name: p.name, color: p.color })),
    [projects]
  );

  const availableTags = useMemo(() => {
    const set = new Set<string>();
    for (const t of tasks) for (const tag of t.tags) set.add(tag);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [tasks]);

  // Events for the visible horizon (today through horizonEnd, end exclusive).
  // useLocalDay keeps the window anchored to the CURRENT day across overnight
  // foregrounds, not the day the screen last rendered.
  const localDay = useLocalDay();
  const { data: events = NO_EVENTS, isError: eventsFailed } = useCalendarEvents(
    localDay,
    addDaysISO(localDay, HORIZON_DAYS + 1)
  );
  const eventsByDay = useMemo(() => groupCalendarEventsByDay(events), [events]);

  const curated = config.group === 'date' && isManualSort(config);
  const sections = useMemo(
    () => buildSections(filterByConfig(tasks, config), [...eventsByDay.keys()]),
    [tasks, config, eventsByDay]
  );

  // Collapsed days keep their header but drop their rows from the list, and
  // folding or opening one animates its rows. See lib/section-transitions.ts.
  const resetKey = useMemo(
    () => JSON.stringify({ ...config, collapsed: [] }),
    [config]
  );
  const transitions = useSectionTransitions(sections, {
    collapsed: config.collapsed,
    resetKey,
  });
  const renderSections = transitions.sections;
  const countByKey = useMemo(
    () => new Map(sections.map((s) => [s.key, s.data.length])),
    [sections]
  );
  const sectionOpenCount = useSectionOpenCounts(sections);

  // The header renderer reads these through refs so it keeps its identity
  // across data changes; a new renderer would re-render every cell. A header
  // still redraws when its own section object changes, which `buildSections`
  // does whenever the tasks, the config or the events change.
  const configRef = useRef(config);
  configRef.current = config;
  const countByKeyRef = useRef(countByKey);
  countByKeyRef.current = countByKey;
  const eventsByDayRef = useRef(eventsByDay);
  eventsByDayRef.current = eventsByDay;

  // Ghosts are rows folding out of view; they are not part of the order a
  // drop writes.
  const { liveIds, isArriving, isDeparting } = transitions;
  const onReorder = useCallback(
    (key: string, ids: string[], taskId: string) => {
      void reorderTasks(taskId, liveIds(key, ids)).catch(() => {});
    },
    [liveIds]
  );

  const onMove = useCallback(
    (taskId: string, _from: string, toKey: string, destIds: string[]) => {
      // A collapsed day isn't a drop target (v1) — snap back.
      if (isCollapsed(config, toKey)) {
        invalidateTasks();
        return;
      }
      void moveTask(taskId, sectionTarget(toKey), liveIds(toKey, destIds)).catch(
        () => {}
      );
    },
    [config, liveIds]
  );

  const renderHeader = useCallback(
    (section: DraggableSection) => {
      const collapsed = isCollapsed(configRef.current, section.key);
      const count = countByKeyRef.current.get(section.key) ?? section.data.length;
      // Day sections are keyed by YYYY-MM-DD, so the key doubles as the
      // events lookup; sentinel sections (overdue/later/anytime) miss the map.
      const dayEvents: CalendarEvent[] =
        eventsByDayRef.current.get(section.key) ?? [];
      // "(0)" over visible event rows reads as a bug — drop the count when
      // the day only has events.
      const showCount = count > 0 || dayEvents.length === 0;
      // "Today" and "Tomorrow" still print their date, so the first two
      // sections read the same way as the days after them. A day section is
      // keyed by its date, and its title is that date unless it was renamed.
      const dayDate = ISO_DAY.test(section.key) ? headerDayLabel(section.key) : null;
      const relativeDayDate = dayDate && dayDate !== section.title ? dayDate : null;
      return (
        <View>
          <SectionHeaderButton
            collapsed={collapsed}
            onToggle={() =>
              setConfig(toggleCollapsed(configRef.current, section.key))
            }
          >
            <Ionicons
              name={collapsed ? 'chevron-forward' : 'chevron-down'}
              size={14}
              color={section.key === 'overdue' ? lift(OVERDUE_COLOR) : c.textFaint}
            />
            <Text
              style={[
                sectionHeaderStyles.text,
                section.key === 'overdue' && styles.overdueText,
              ]}
              numberOfLines={1}
            >
              {section.title}
              {relativeDayDate ? (
                <Text style={sectionHeaderStyles.date}>{`  ${relativeDayDate}`}</Text>
              ) : null}
            </Text>
            {showCount ? <SectionCount value={count} /> : null}
          </SectionHeaderButton>
          {!collapsed &&
            dayEvents.map((e) => <CalendarEventRow key={e.id} event={e} />)}
        </View>
      );
    },
    [setConfig, sectionHeaderStyles, styles, c, lift]
  );

  // This layout never shows a finished task (`upcomingSectionKey` drops it),
  // even with "show completed" on, so a completed row always leaves. It used
  // to read the config here, and with Show completed on the row skipped its
  // exit and vanished on the tap.
  //
  // A reschedule leaves when it changes the row's day section. The filters
  // still apply, so a row the config would now hide leaves too.
  const leavesSection = useMemo(
    () =>
      leavesBySection((t) =>
        filterByConfig([t], configRef.current).length === 0
          ? null
          : upcomingSectionKey(t, addDaysLocalISO(HORIZON_DAYS))
      ),
    []
  );
  const renderTask = useCallback(
    (
      task: Task,
      drag: () => void,
      isActive: boolean,
      sectionKey: string
    ) => {
      const departing = isDeparting(sectionKey, task.id);
      return (
      <RowLift isActive={isActive}>
        <TaskItem
          task={task}
          onPress={handlePress}
          onDragStart={departing ? undefined : drag}
          arriving={isArriving(sectionKey, task.id)}
          departing={departing}
          leavesSection={leavesSection}
          // A day section's header is the day, so its rows keep only their
          // time. The sentinel sections (Overdue / Later / Anytime) name no
          // single day, so those rows still print their own.
          hideScheduledDay={isDayKey(sectionKey)}
          openInSection={sectionOpenCount(sectionKey)}
        />
      </RowLift>
      );
    },
    [handlePress, leavesSection, sectionOpenCount, isArriving, isDeparting]
  );

  // Memoised so the lists below do not see a new element on every render.
  const refreshControl = useMemo(
    () => (
      <RefreshControl
        refreshing={refreshing}
        onRefresh={onRefresh}
        tintColor={c.accent}
        // Android draws the spinner on a disc that is white by default.
        progressBackgroundColor={c.surfaceRaised}
      />
    ),
    [refreshing, onRefresh, c]
  );
  const emptyState = useMemo(
    () => (
      <View style={styles.empty}>
        <Text style={styles.emptyText}>Nothing coming up</Text>
        <Text style={styles.emptyHint}>Tap + to add a task.</Text>
      </View>
    ),
    [styles]
  );

  return (
    <View style={styles.container}>
      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
        <AgendaTitle />
        <View style={styles.topActions}>
          <Pressable onPress={() => setShowDisplay(true)} hitSlop={8} style={styles.iconBtn}>
            <Ionicons name="options-outline" size={22} color={c.accent} />
            {!isDefault ? <View style={styles.activeDot} /> : null}
          </Pressable>
          <AgendaLayoutToggle />
          <Pressable
            onPress={() => router.push('/search' as never)}
            hitSlop={8}
            style={styles.iconBtn}
          >
            <Ionicons name="search" size={22} color={c.accent} />
          </Pressable>
          <ListActionsMenu />
        </View>
      </View>
      <UpdatingBar visible={loadState.showUpdating} />
      <CalendarEventsNotice visible={eventsFailed} />

      {loadState.showSkeleton ? (
        <ListSkeleton rows={6} />
      ) : loadState.showError ? (
        <ListError onRetry={refetch} />
      ) : curated ? (
        <SectionedDraggableList
          sections={renderSections}
          renderHeader={renderHeader}
          renderTask={renderTask}
          onReorder={onReorder}
          onMove={onMove}
          refreshControl={refreshControl}
          contentContainerStyle={styles.listContent}
        />
      ) : (
        <GroupedTaskList
          tasks={tasks}
          projects={projectList}
          config={config}
          onConfigChange={setConfig}
          onTaskPress={handlePress}
          refreshControl={refreshControl}
          // The curated branch above is a run of day columns, so it says
          // "nothing" by showing empty days. Any other grouping has no such
          // shape to fall back on and would render blank.
          ListEmptyComponent={emptyState}
          contentContainerStyle={styles.listContent}
        />
      )}

      <QuickAddButton />
      <TaskEditModalV2
        task={editing}
        visible={editing !== null}
        onClose={() => setEditing(null)}
        onSaved={invalidateTasks}
      />
      <DisplaySheet
        visible={showDisplay}
        onClose={() => setShowDisplay(false)}
        config={config}
        onChange={setConfig}
        onReset={reset}
        isDefault={isDefault}
        projects={projectList}
        availableTags={availableTags}
      />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  container: { flex: 1, backgroundColor: c.background },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 4,
  },
  topTitle: { fontSize: 22, fontWeight: '700', color: c.text },
  topActions: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  iconBtn: { padding: 4 },
  activeDot: {
    position: 'absolute',
    top: 2,
    right: 2,
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: c.accent,
  },
  listContent: { paddingBottom: 96, flexGrow: 1 },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 80,
  },
  // textTertiary, not textMuted: it sits on `background`, where gray-500 is
  // under 4.5:1.
  emptyText: { fontSize: 16, color: c.textTertiary, fontWeight: '600' },
  emptyHint: { fontSize: 13, color: c.textFaint, marginTop: 4 },
  // The overdue red is data like a priority colour, so dark lifts it.
  overdueText: { color: liftColor(OVERDUE_COLOR, c.scheme) },
}));
