import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  RefreshControl,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';

import Animated, { FadeIn } from 'react-native-reanimated';

import TaskItem from '@/components/TaskItem';
import { FoldAway } from '@/components/FoldAway';
import { RowLift } from '@/components/RowLift';
import { GardenStrip } from '@/components/GardenStrip';
import { AgendaTitle } from '@/components/SwapTitle';
import QuickAddButton from '@/components/QuickAddButton';
import TaskEditModalV2 from '@/components/TaskEditModalV2';
import DisplaySheet from '@/components/DisplaySheet';
import GroupedTaskList from '@/components/GroupedTaskList';
import CalendarEventRow from '@/components/CalendarEventRow';
import CalendarEventsNotice from '@/components/CalendarEventsNotice';
import { ListActionsMenu, SHOW_AS_TIMELINE } from '@/components/ListActionsMenu';
import { OptionSheet, SCHEDULE_OPTIONS } from '@/components/OptionSheet';
import { DisplayButton, HeaderButton, ScreenHeader } from '@/components/ScreenHeader';
import {
  SectionCount,
  SectionHeaderAction,
  SectionHeaderButton,
  SectionHeaderRow,
  useSectionHeaderStyles,
} from '@/components/SectionHeader';
import SectionedDraggableList, {
  type DraggableSection,
} from '@/components/SectionedDraggableList';
import {
  ListError,
  ListSkeleton,
  UpdatingBar,
} from '@/components/ListPlaceholder';
import { hapticLight } from '@/lib/haptics';
import { useListLoadState } from '@/lib/list-load-state';
import { dayPhrase, rescheduleInput } from '@/lib/reschedule';
import { inTodayUniverse, leavesBySection } from '@/lib/row-leave';
import {
  bulkRescheduleTasks,
  invalidateTasks,
  moveTask,
  reorderTasks,
  useTodayTasks,
} from '@/lib/task-queries';
import { useSectionOpenCounts } from '@/lib/section-counts';
import { addDaysISO, useCalendarEvents, useLocalDay } from '@/lib/calendar-queries';
import { useRefreshOnFocus, usePullToRefresh } from '@/lib/query-client';
import { useScreenActive } from '@/lib/screen-activity';
import { useDisplayProjects } from '@/lib/display-projects';
import { useDisplayConfig } from '@/lib/use-display-config';
import { useSectionTransitions } from '@/lib/use-section-transitions';
import { useBulkReport } from '@/lib/use-bulk-report';
import { makeStyles, useColors } from '@/lib/use-theme';
import { partitionToday, todayUniverse } from '@do-done/task-engine';
import {
  calendarEventsOnDay,
  filterByConfig,
  isCollapsed,
  isManualSort,
  resolveQuickSchedule,
  toggleCollapsed,
  todayLocalISO,
} from '@do-done/shared';
import type {
  CalendarEvent,
  QuickScheduleKey,
  Task,
  UpdateTaskInput,
} from '@do-done/shared';

const FOCUS = 'focus';
/** Stable while events load, so the memoised list header keeps its identity. */
const NO_EVENTS: CalendarEvent[] = [];
const LAYOUT_ACTIONS = [SHOW_AS_TIMELINE];
/**
 * Stable while the tasks load. A `= []` default is a new array on every
 * render, and the sections built from it are handed to
 * `useSectionTransitions`, which updates state when they change.
 */
const NO_TASKS: Task[] = [];
const OTHER = 'other';
const OVERDUE = 'overdue';

/**
 * Rows are keyed by section, so a task that moves between two of them mounts
 * fresh where it lands. That is what lets it open up there while its old row
 * folds shut, rather than the two swapping places in one frame. Every id the
 * list hands back is still the task's own.
 */
const rowKey = (task: Task, sectionKey: string) =>
  sectionKey === OTHER ? task.id : `${sectionKey}:${task.id}`;

/** What Today says when there is nothing on it. Fades in rather than cutting. */
function TodayEmpty() {
  const styles = useStyles();
  return (
    <Animated.View entering={FadeIn.duration(220)} style={styles.empty}>
      <Text style={styles.emptyText}>Nothing scheduled today</Text>
      <Text style={styles.emptyHint}>Tap + to add a task.</Text>
    </Animated.View>
  );
}

/** Today's Google Calendar events — the fixed skeleton of the day, shown
 *  above the task list so tasks can be planned around them. */
function TodaySchedule({ events }: { events: CalendarEvent[] }) {
  const scheduleStyles = useScheduleStyles();
  const todayEvents = calendarEventsOnDay(events, todayLocalISO());
  if (todayEvents.length === 0) return null;
  return (
    <View style={scheduleStyles.card}>
      <Text style={scheduleStyles.heading}>Today’s schedule</Text>
      {todayEvents.map((e) => (
        <CalendarEventRow key={e.id} event={e} />
      ))}
    </View>
  );
}

const useScheduleStyles = makeStyles((c) => ({
  card: {
    backgroundColor: c.surface,
    borderRadius: 12,
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 4,
    paddingVertical: 8,
  },
  heading: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    color: c.textFaint,
    paddingHorizontal: 16,
    paddingBottom: 4,
  },
}));

export function TodayView() {
  // Off view, its lists go inactive rather than refetching on every write.
  // See lib/screen-activity.ts.
  const active = useScreenActive();
  const styles = useStyles();
  const sectionHeaderStyles = useSectionHeaderStyles();
  const c = useColors();
  const router = useRouter();
  const report = useBulkReport();
  const todayQuery = useTodayTasks({ subscribed: active });
  const { data: allTasks = NO_TASKS, refetch } = todayQuery;
  // Whether we have an answer at all — "Nothing scheduled today" is only ever
  // shown once we do. On a cold start that's the restored cache; failing that,
  // a skeleton until the fetch lands.
  const loadState = useListLoadState(todayQuery);
  const projectList = useDisplayProjects();
  // Today only, in the device's local day (the fetch passes the device
  // timezone so the server resolves the same day the user is looking at;
  // useLocalDay rolls the window over when the app foregrounds on a new day).
  const localDay = useLocalDay();
  const { data: events = NO_EVENTS, isError: eventsFailed } = useCalendarEvents(
    localDay,
    addDaysISO(localDay, 1)
  );
  const [editing, setEditing] = useState<Task | null>(null);
  const [showDisplay, setShowDisplay] = useState(false);
  const { config, setConfig, reset, isDefault } = useDisplayConfig('today');
  useRefreshOnFocus(todayQuery);
  const { refreshing, onRefresh } = usePullToRefresh(refetch);

  const handlePress = useCallback((t: Task) => setEditing(t), []);

  const universe = useMemo(
    () => todayUniverse(allTasks, todayLocalISO()),
    [allTasks]
  );

  const availableTags = useMemo(() => {
    const set = new Set<string>();
    for (const t of universe) for (const tag of t.tags) set.add(tag);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [universe]);

  const curated = config.group === 'none' && isManualSort(config);

  // Curated layout works over the filter-applied universe, split into the three
  // Today sections (overdue · focus · other).
  const filtered = useMemo(() => filterByConfig(universe, config), [universe, config]);
  const { overdue, focus, other } = useMemo(
    () => partitionToday(filtered, 3),
    [filtered]
  );

  const sections = useMemo<DraggableSection[]>(
    () => [
      // An ordinary section, so a late task can be opened, ticked, swiped,
      // selected and dragged like any other. It was a card in the list's
      // header, and its rows could only be rescheduled.
      ...(overdue.length > 0
        ? [{ key: OVERDUE, title: 'Overdue', data: overdue }]
        : []),
      { key: FOCUS, title: 'Focus', data: focus },
      { key: OTHER, title: 'Other tasks', data: other },
    ],
    [overdue, focus, other]
  );

  // Collapsed sections keep their header but drop their rows from the list.
  // Folding one, opening one, a task moving between sections and the Overdue
  // section leaving all animate; see lib/section-transitions.ts. Only a change
  // of sort or filter resets.
  const resetKey = useMemo(
    () => JSON.stringify({ ...config, collapsed: [] }),
    [config]
  );
  const transitions = useSectionTransitions(sections, {
    collapsed: config.collapsed,
    resetKey,
    trackMoves: true,
    foldRemovedSections: true,
  });
  const renderSections = transitions.sections;
  const countByKey = useMemo(
    () => new Map(sections.map((s) => [s.key, s.data.length])),
    [sections]
  );
  const sectionOpenCount = useSectionOpenCounts(sections);

  // The header renderer reads these through refs so it keeps its identity
  // across data changes; a new renderer would re-render every cell. A header
  // still redraws when its own section object changes, which is whenever its
  // count or its collapsed state does.
  const configRef = useRef(config);
  configRef.current = config;
  const countByKeyRef = useRef(countByKey);
  countByKeyRef.current = countByKey;

  // Ghosts are rows folding out of view; they are not part of the order a
  // drop writes.
  const { liveIds, isArriving, isDeparting, isDepartingSection, noteDragged, noteLeaving } =
    transitions;
  const onReorder = useCallback(
    (key: string, ids: string[], taskId: string) => {
      void reorderTasks(taskId, liveIds(key, ids)).catch(() => {});
    },
    [liveIds]
  );

  const allTasksRef = useRef(allTasks);
  allTasksRef.current = allTasks;

  // Dragging into Focus pins the task there, and dragging into Other forces it
  // out. Out of Overdue it is also rescheduled for today, or it would go
  // straight back. Returning false puts the row back where it was: a collapsed
  // section takes no drops, and nothing can be made overdue by hand.
  const onMove = useCallback(
    (taskId: string, fromKey: string, toKey: string, destIds: string[]) => {
      if (toKey === OVERDUE || isCollapsed(config, toKey)) return false;
      const input: UpdateTaskInput = {
        focus_override: toKey === FOCUS ? 'include' : 'exclude',
      };
      if (fromKey === OVERDUE) {
        const task = allTasksRef.current.find((t) => t.id === taskId);
        Object.assign(input, rescheduleInput(task, todayLocalISO()));
      }
      // The drop already put the row there; the move it causes in the data is
      // not one to animate again.
      noteDragged(taskId);
      void moveTask(taskId, input, liveIds(toKey, destIds)).catch(() => {});
    },
    [config, noteDragged, liveIds]
  );

  const [reschedulingAll, setReschedulingAll] = useState(false);
  const rescheduleAll = (key: string) => {
    setReschedulingAll(false);
    hapticLight();
    const ids = overdue.map((t) => t.id);
    const date = resolveQuickSchedule(key as QuickScheduleKey);
    noteLeaving(ids);
    report(bulkRescheduleTasks(ids, date), {
      done: 'Scheduled',
      rest: `for ${dayPhrase(date)}`,
      verb: 'reschedule',
    });
  };

  const renderHeader = useCallback(
    (section: DraggableSection) => {
      const isFocus = section.key === FOCUS;
      const isOverdue = section.key === OVERDUE;
      const collapsed = isCollapsed(configRef.current, section.key);
      const count = countByKeyRef.current.get(section.key) ?? section.data.length;
      const header = (
        <SectionHeaderButton
          collapsed={collapsed}
          onToggle={() => setConfig(toggleCollapsed(configRef.current, section.key))}
        >
          <Ionicons
            name={collapsed ? 'chevron-forward' : 'chevron-down'}
            size={14}
            color={isOverdue ? c.dangerStrong : c.textFaint}
          />
          {isFocus ? <Ionicons name="flash" size={13} color={c.accent} /> : null}
          <Text
            style={[
              sectionHeaderStyles.text,
              isFocus && styles.focusHeaderText,
              isOverdue && styles.overdueHeaderText,
            ]}
            numberOfLines={1}
          >
            {section.title}
          </Text>
          <SectionCount value={count} />
        </SectionHeaderButton>
      );
      if (!isOverdue) return header;
      return (
        <FoldAway departing={isDepartingSection(section.key)}>
          <SectionHeaderRow
            action={
              <SectionHeaderAction
                label="Reschedule all"
                onPress={() => setReschedulingAll(true)}
              />
            }
          >
            {header}
          </SectionHeaderRow>
        </FoldAway>
      );
    },
    [setConfig, isDepartingSection, sectionHeaderStyles, styles, c]
  );

  // A reschedule leaves Today when the task is no longer in Today's universe
  // (scheduled after today and not a Focus pick), or the filters now hide it.
  // Moving between Focus and Other is a move within the list, not an exit.
  // Read through refs so the predicate, and `renderTask`, stay stable.
  const inView = useCallback(
    (t: Task) => inTodayUniverse(allTasksRef.current, t, todayLocalISO()),
    []
  );
  const leavesSection = useMemo(
    () =>
      leavesBySection((t) =>
        inView(t) && filterByConfig([t], configRef.current).length > 0
          ? 'today'
          : null
      ),
    [inView]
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
          // By section rather than by the Focus set: a task folding out of
          // Focus is no longer in it, and its star should not blink off first.
          focused={sectionKey === FOCUS}
          // This screen *is* today, so a row scheduled for today has nothing
          // to add by saying so. It is set per row rather than for the screen
          // because the Focus section pulls in work that isn't today's — a
          // task scheduled Friday, or none at all — and "Fri, Aug 21" sitting
          // under the Today heading is exactly what those rows need to say.
          hideScheduledDay={task.scheduled_date === localDay}
          openInSection={sectionOpenCount(sectionKey)}
          leavesSection={leavesSection}
        />
      </RowLift>
      );
    },
    [handlePress, localDay, leavesSection, sectionOpenCount, isArriving, isDeparting]
  );

  const isEmpty =
    overdue.length === 0 && focus.length === 0 && other.length === 0;

  // Built once per change rather than inline, so the memoised lists below do
  // not see a new element on every render of this screen.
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
  const listHeader = useMemo(
    () => (
      <>
        <GardenStrip active={active} />
        <TodaySchedule events={events} />
      </>
    ),
    [events, active]
  );
  const emptyState = useMemo(() => <TodayEmpty />, []);

  return (
    <View style={styles.container}>
      <ScreenHeader title={<AgendaTitle />}>
        <DisplayButton isDefault={isDefault} onPress={() => setShowDisplay(true)} />
        <HeaderButton
          icon="search"
          label="Search"
          onPress={() => router.push('/search' as never)}
        />
        <ListActionsMenu actions={LAYOUT_ACTIONS} />
      </ScreenHeader>
      <UpdatingBar visible={loadState.showUpdating} />
      <CalendarEventsNotice visible={eventsFailed} />

      {loadState.showSkeleton ? (
        <ListSkeleton />
      ) : loadState.showError ? (
        <ListError onRetry={refetch} />
      ) : curated ? (
        // One list, empty or not. It used to be swapped for a separate empty
        // view the moment the last task left, replacing the whole screen in one
        // frame. Kept mounted, the message fades in where the rows were.
        //
        // Passed only when the day really is empty, not merely when no rows
        // are drawn: with every section collapsed there are no rows and still
        // work to do, so the headers stay.
        <SectionedDraggableList
          sections={renderSections}
          rowKey={rowKey}
          renderHeader={renderHeader}
          renderTask={renderTask}
          onReorder={onReorder}
          onMove={onMove}
          refreshControl={refreshControl}
          ListHeaderComponent={listHeader}
          ListEmptyComponent={isEmpty ? emptyState : undefined}
          contentContainerStyle={styles.listContent}
        />
      ) : (
        <GroupedTaskList
          tasks={universe}
          projects={projectList}
          config={config}
          onConfigChange={setConfig}
          onTaskPress={handlePress}
          inView={inView}
          refreshControl={refreshControl}
          // The same answer the curated branch gives above. Regrouping or
          // re-sorting the day does not change what there is to say about an
          // empty one.
          ListEmptyComponent={emptyState}
          contentContainerStyle={styles.listContent}
        />
      )}

      {/* Scheduled for today by default — that is what this screen is, and an
          undated task captured here would drop straight out of the list it was
          added to. The composer's chip shows the day, a typed date replaces it,
          and `localDay` rolls it over when the app comes back on a new day. */}
      <QuickAddButton scheduledDate={localDay} />
      <TaskEditModalV2
        task={editing}
        visible={editing !== null}
        onClose={() => setEditing(null)}
        onSaved={invalidateTasks}
      />
      <OptionSheet
        visible={reschedulingAll}
        // No count: the section empties on the tap, while the sheet is still
        // closing, and it would read "0".
        title="Reschedule all overdue tasks"
        options={SCHEDULE_OPTIONS}
        onPick={rescheduleAll}
        onClose={() => setReschedulingAll(false)}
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
  container: {
    flex: 1,
    backgroundColor: c.background,
  },
  listContent: {
    paddingBottom: 96,
    flexGrow: 1,
  },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 80,
  },
  // textTertiary, not textMuted: it sits on `background`, where gray-500 is
  // under 4.5:1.
  emptyText: {
    fontSize: 16,
    color: c.textTertiary,
    fontWeight: '600',
  },
  emptyHint: {
    fontSize: 13,
    color: c.textFaint,
    marginTop: 4,
  },
  // Focus keeps the accent: it is the one section that is a claim about the
  // day rather than a bucket, and the ⚡ beside it is already indigo.
  focusHeaderText: { color: c.accent },
  overdueHeaderText: { color: c.dangerStrong },
}));
