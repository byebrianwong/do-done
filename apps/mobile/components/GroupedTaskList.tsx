import React, { useCallback, useMemo, useRef } from 'react';
import type { RefreshControlProps } from 'react-native';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import TaskItem from '@/components/TaskItem';
import { FoldAway } from '@/components/FoldAway';
import { RowLift } from '@/components/RowLift';
import {
  SectionCount,
  SectionHeaderButton,
  headerDayLabel,
  useSectionHeaderStyles,
} from '@/components/SectionHeader';
import { useColors, useLift } from '@/lib/use-theme';
import SectionedDraggableList, {
  type DraggableSection,
} from '@/components/SectionedDraggableList';
import {
  adoptTaskOrder,
  invalidateTasks,
  moveTask,
  reorderTasks,
} from '@/lib/task-queries';
import { useCountGetter, useSectionOpenCounts } from '@/lib/section-counts';
import { displayGroupOf, leavesBySection } from '@/lib/row-leave';
import { useSectionTransitions } from '@/lib/use-section-transitions';
import {
  applyDisplay,
  dateGroupNamesTheDay,
  isCollapsed,
  isManualSort,
  toggleCollapsed,
  withSort,
} from '@do-done/shared';
import type {
  DisplayConfig,
  GroupDropTarget,
  Task,
  TaskPriority,
  TaskStatus,
  UpdateTaskInput,
} from '@do-done/shared';

interface DisplayProject {
  id: string;
  name: string;
  color: string;
}

interface Props {
  tasks: Task[];
  projects?: DisplayProject[];
  config: DisplayConfig;
  /** Omitted on a read-only list (Completed), where a row opens nothing. */
  onTaskPress?: (t: Task) => void;
  /** Lets a drag in a *sorted* view convert it to manual sort. Without it, a
   *  drag under a non-manual sort just snaps back. */
  onConfigChange?: (next: DisplayConfig) => void;
  /** Every row belongs to the project in the title bar (the project screen), so
   *  the subline saying so on all of them would be pure repetition. */
  hideProject?: boolean;
  /** Open tasks in the project this whole list is, for the celebration gate. */
  openInProject?: number;
  /**
   * Whether a section's open count answers "was that the last one?".
   *
   * True everywhere a section is a slice of one axis of one list. False on a
   * tag view, which cuts across projects and statuses — its "Open" section is
   * not a section of *work*, so a count taken from it would fire the spark on
   * a guess. Passing nothing is how a surface says it cannot tell (see
   * `sparkReason`), which is exactly what `false` produces here.
   */
  sectionCounts?: boolean;
  /**
   * Drop groups with no tasks in them.
   *
   * `applyDisplay` emits every non-terminal status column even when empty, on
   * purpose: they are drop targets, so a task can be dragged into a status
   * nothing currently has. That is worth it on All, where most columns are
   * populated — and costs on a project or tag page, where a handful of tasks
   * sit under two or three empty headers ("INBOX (0)", "LATER (0)") that push
   * the actual work down the screen. Those two screens listed only non-empty
   * sections before they adopted the display engine, so this restores what
   * they showed. The trade is theirs alone: you can no longer drag a task into
   * a status that is empty *there*, which is also what they did before.
   */
  hideEmptyGroups?: boolean;
  refreshControl?: React.ReactElement<RefreshControlProps>;
  contentContainerStyle?: object;
  /** Shown when the list is empty — skeleton, error, or the view's own copy. */
  ListEmptyComponent?: React.ReactElement | null;
  /**
   * Whether a completed row stays in this list. Defaults to the config's
   * "Show completed". The Inbox passes false: its query is `status = inbox`,
   * so a done task cannot stay there whatever the config says.
   */
  keepsCompleted?: boolean;
  /** The Completed screen: a reopened row leaves. See `TaskItem`. */
  dropsReopened?: boolean;
  /**
   * For a caller that hands this list an already-narrowed `tasks` (Today
   * passes its universe): whether a task, as it would be after a write, is
   * still in that narrower set. Feeds the reschedule exit, not rendering.
   */
  inView?: (task: Task) => boolean;
}

/** Translate a group's drop target into the task patch a cross-section drop implies. */
function patchForDrop(drop: GroupDropTarget): UpdateTaskInput {
  switch (drop.field) {
    case 'status':
      return { status: drop.value as TaskStatus };
    case 'priority':
      return { priority: drop.value as TaskPriority };
    case 'project_id':
      return { project_id: drop.value };
    case 'scheduled_date':
      return { scheduled_date: drop.value };
  }
}

/**
 * The generic Display rendering: applyDisplay() → SectionedDraggableList, with
 * the drag matrix shared across the All / Today / Upcoming "override" modes.
 * Cross-section drag maps the target group's drop target to a task patch;
 * reorder persists only under manual sort (else the engine owns the order).
 */
function GroupedTaskList({
  tasks,
  projects,
  config,
  onTaskPress,
  onConfigChange,
  hideProject,
  openInProject,
  sectionCounts = true,
  hideEmptyGroups,
  refreshControl,
  contentContainerStyle,
  ListEmptyComponent,
  keepsCompleted: keepsCompletedProp,
  dropsReopened = false,
  inView,
}: Props) {
  const sectionHeaderStyles = useSectionHeaderStyles();
  const c = useColors();
  const lift = useLift();
  const { sections, meta } = useMemo(() => {
    const all = applyDisplay(tasks, config, { projects });
    // Filtered on the group's own tasks, not on what gets rendered: a
    // collapsed section renders no rows and must still keep its header.
    const groups = hideEmptyGroups
      ? all.filter((g) => g.tasks.length > 0)
      : all;
    const sections: DraggableSection[] = groups.map((g) => ({
      key: g.key,
      title: g.label,
      data: g.tasks,
    }));
    const meta = new Map(
      groups.map((g) => [
        g.key,
        { color: g.color, drop: g.drop, count: g.count, day: g.day },
      ])
    );
    return { sections, meta };
  }, [tasks, config, projects, hideEmptyGroups]);

  // What the list actually renders: collapsed sections keep their header but
  // drop their rows. The full `sections` (above) still drive the freeze/convert
  // refs, so a collapsed section's order is preserved.
  //
  // Folding a section shut or opening it animates its rows rather than
  // swapping them in one frame, and on a list that hides its empty groups the
  // header of a group whose last task just left folds away after it. Any other
  // change to the config is a different list, and snaps.
  const resetKey = useMemo(
    () => JSON.stringify({ ...config, collapsed: [] }),
    [config]
  );
  const transitions = useSectionTransitions(sections, {
    collapsed: config.collapsed,
    resetKey,
    foldRemovedSections: hideEmptyGroups,
  });
  const renderSections = transitions.sections;
  const { isDepartingSection, isArriving, isDeparting } = transitions;
  // Ghosts are rows folding out of view; they are not part of the order a
  // drop writes. Read through a ref, like the rest of the drop state.
  const liveIdsRef = useRef(transitions.liveIds);
  liveIdsRef.current = transitions.liveIds;

  // Read at the tap, not passed as numbers: both change on every completion,
  // and a changed prop re-renders every row it reaches. See lib/section-counts.
  const sectionOpenCount = useSectionOpenCounts(sections);
  const projectOpenCount = useCountGetter(openInProject);

  const metaRef = useRef(meta);
  metaRef.current = meta;
  const manualRef = useRef(isManualSort(config));
  manualRef.current = isManualSort(config);
  // Refs so the stable callbacks below can read the latest sections/config and
  // freeze the displayed order when converting a sorted view to manual.
  const sectionsRef = useRef(sections);
  sectionsRef.current = sections;
  const configRef = useRef(config);
  configRef.current = config;
  const onConfigChangeRef = useRef(onConfigChange);
  onConfigChangeRef.current = onConfigChange;

  // A drag in a sorted view switches it to manual sort, on the drop itself
  // rather than after the write. It used to switch once the server answered.
  // Until then the view was still sorted by the old field, so the cache's new
  // order was shown sorted that way: the dropped row went back to its sorted
  // place for a round trip, then jumped to where the finger had left it.
  //
  // Switching first is safe because the drag list keeps showing the dropped
  // order until the cache changes a task (`carryDrop`), and the cache's next
  // change is the new order. Returns what to call if the write fails: the old
  // sort comes back, since the cache goes back to the old order too.
  const makeManual = useCallback((convert: (next: DisplayConfig) => void) => {
    const before = configRef.current.sort;
    convert(withSort(configRef.current, 'manual'));
    return () => convert({ ...configRef.current, sort: before });
  }, []);

  const onReorder = useCallback(
    (sectionKey: string, rawIds: string[], taskId: string) => {
      const ids = liveIdsRef.current(sectionKey, rawIds);
      if (manualRef.current) {
        void reorderTasks(taskId, ids).catch(() => {});
        return;
      }
      // Sorted view: dragging converts it to manual. The full displayed order
      // (this section reordered) becomes the manual order of the tasks in it,
      // and the sort flips to manual. Tasks the view hides keep their places.
      const convert = onConfigChangeRef.current;
      if (!convert) {
        invalidateTasks();
        return;
      }
      const allIds = sectionsRef.current.flatMap((s) =>
        s.key === sectionKey ? ids : s.data.map((t) => t.id)
      );
      const undo = makeManual(convert);
      void adoptTaskOrder(allIds).catch(undo);
    },
    [makeManual]
  );

  const onMove = useCallback(
    (taskId: string, _from: string, toKey: string, rawDestIds: string[]) => {
      const destIds = liveIdsRef.current(toKey, rawDestIds);
      // Collapsed sections aren't drop targets in v1 — snap back, expand to
      // drop in. Refused by returning false: a refetch would come back
      // unchanged and leave the row where the finger let go of it.
      if (isCollapsed(configRef.current, toKey)) return false;
      const drop = metaRef.current.get(toKey)?.drop;
      if (!drop) return false;
      if (manualRef.current) {
        void moveTask(taskId, patchForDrop(drop), destIds).catch(() => {});
        return;
      }
      // Sorted view: apply the field change AND adopt the full displayed order
      // (moved task removed from its old section, dest uses destIds), and flip
      // the sort to manual. With no way to flip it, the drop is refused.
      const convert = onConfigChangeRef.current;
      if (!convert) return false;
      const allIds = sectionsRef.current.flatMap((s) =>
        s.key === toKey
          ? destIds
          : s.data.map((t) => t.id).filter((id) => id !== taskId)
      );
      const undo = makeManual(convert);
      void moveTask(taskId, patchForDrop(drop), allIds, { adopt: true }).catch(
        undo
      );
    },
    [makeManual]
  );

  const renderHeader = useCallback((section: DraggableSection) => {
    if (!section.title) return <View style={styles.noneHeader} />;
    const departing = isDepartingSection(section.key);
    const m = metaRef.current.get(section.key);
    // A group's colour (a project's, a status's) is data, so dark lifts it.
    const color = m?.color ? lift(m.color) : c.textFaint;
    // Full count (not the rendered-rows count, which is 0 when collapsed).
    const count = m?.count ?? section.data.length;
    const collapsed = isCollapsed(configRef.current, section.key);
    const toggle = onConfigChangeRef.current;
    return (
      <FoldAway departing={departing}>
        <SectionHeaderButton
          collapsed={collapsed}
          onToggle={
            toggle && !departing
              ? () => toggle(toggleCollapsed(configRef.current, section.key))
              : undefined
          }
        >
          <Ionicons
            name={collapsed ? 'chevron-forward' : 'chevron-down'}
            size={14}
            color={c.textFaint}
          />
          <View style={[sectionHeaderStyles.dot, { backgroundColor: color }]} />
          <Text style={sectionHeaderStyles.text} numberOfLines={1}>
            {section.title}
            {/* "Today" and "Tomorrow" also print their date. */}
            {m?.day ? (
              <Text style={sectionHeaderStyles.date}>
                {`  ${headerDayLabel(m.day)}`}
              </Text>
            ) : null}
          </Text>
          <SectionCount value={count} />
        </SectionHeaderButton>
      </FoldAway>
    );
  }, [isDepartingSection, sectionHeaderStyles, c, lift]);

  // With "show completed" on, a ticked-off task stays in this list, so its row
  // must not play the collapse-and-vanish completion exit.
  const keepsCompleted = keepsCompletedProp ?? config.showCompleted;
  // A reschedule plays the move exit only when it changes the row's group, or
  // takes it out of the list. Same function the list places rows with.
  // Read through refs so the predicate, and so `renderTask`, stays the same
  // object while the data under it changes. It is only called on a tap.
  const inViewRef = useRef(inView);
  inViewRef.current = inView;
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  const leavesSection = useMemo(
    () =>
      leavesBySection((t) =>
        inViewRef.current && !inViewRef.current(t)
          ? null
          : displayGroupOf(t, configRef.current, {
              projects: projectsRef.current,
            })
      ),
    []
  );
  // A status-grouped list puts the status in the header above every row it
  // applies to, so the row saying it again is pure repetition — the same
  // reasoning web's `hideStatusBadge` has always followed.
  const groupedByStatus = config.group === 'status';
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
          onPress={onTaskPress}
          onDragStart={departing ? undefined : drag}
          arriving={isArriving(sectionKey, task.id)}
          departing={departing}
          keepsCompleted={keepsCompleted}
          dropsReopened={dropsReopened}
          leavesSection={leavesSection}
          hideProject={hideProject}
          hideStatus={groupedByStatus}
          // Under a "Today" or "Tomorrow" header the row's own day is pure
          // repetition; under "This week" or "Later" it is the only thing
          // saying which day, so it stays.
          hideScheduledDay={dateGroupNamesTheDay(sectionKey)}
          openInSection={sectionCounts ? sectionOpenCount(sectionKey) : undefined}
          openInProject={projectOpenCount}
        />
      </RowLift>
      );
    },
    [
      isArriving,
      isDeparting,
      onTaskPress,
      keepsCompleted,
      dropsReopened,
      leavesSection,
      hideProject,
      groupedByStatus,
      sectionCounts,
      sectionOpenCount,
      projectOpenCount,
    ]
  );

  return (
    <SectionedDraggableList
      sections={renderSections}
      renderHeader={renderHeader}
      renderTask={renderTask}
      onReorder={onReorder}
      onMove={onMove}
      refreshControl={refreshControl}
      contentContainerStyle={contentContainerStyle}
      ListEmptyComponent={ListEmptyComponent}
    />
  );
}

/**
 * Memoised for the same reason as `SectionedDraggableList`: a screen that
 * re-renders for its own reasons should not re-render its list.
 */
export default React.memo(GroupedTaskList);

const styles = StyleSheet.create({
  noneHeader: { height: 8 },
});
