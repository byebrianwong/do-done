import React, { useEffect, useState } from 'react';
import {
  BackHandler,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  LinearTransition,
  SlideInDown,
  SlideOutDown,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PRIORITY_CONFIG, resolveQuickSchedule } from '@do-done/shared';
import type { QuickScheduleKey, TaskPriority } from '@do-done/shared';
import { hapticLight, hapticMedium, hapticSuccess } from '@/lib/haptics';
import {
  bulkCompleteTasks,
  bulkDeleteTasks,
  bulkRescheduleTasks,
  bulkUpdateTasks,
  cachedTask,
  createProject,
  useProjects,
  type BulkWriteResult,
} from '@/lib/task-queries';
import { dayPhrase } from '@/lib/reschedule';
import { sharedProjectId } from '@/lib/shared-project';
import { TAB_BAR_ROW_HEIGHT } from '@/lib/tab-bar-motion';
import { useTaskSelection } from '@/lib/task-selection';
import { useBulkReport, type BulkWords } from '@/lib/use-bulk-report';
import { makeStyles, useColors } from '@/lib/use-theme';
import { OptionSheet, SCHEDULE_OPTIONS, type SheetOption } from './OptionSheet';
import { ProjectPickerSheet } from './ProjectPickerSheet';

type Sheet = 'schedule' | 'priority' | 'move' | null;

const PRIORITY_ORDER: TaskPriority[] = ['p1', 'p2', 'p3', 'p4'];

function BarButton({
  icon,
  label,
  danger,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  danger?: boolean;
  onPress: () => void;
}) {
  const styles = useStyles();
  const c = useColors();
  const color = danger ? c.danger : c.textSecondary;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.barBtn, pressed && styles.barBtnPressed]}
    >
      <Ionicons name={icon} size={22} color={color} />
      <Text style={[styles.barBtnLabel, { color }]}>{label}</Text>
    </Pressable>
  );
}

/**
 * Floating bulk-action toolbar — the primary surface for acting on a
 * multi-selection. Mounted once at the app root; renders nothing until a list's
 * ⋯ menu arms selection mode, then docks over the tab bar with Schedule, Move,
 * Priority, Complete and Delete, plus the selected count and a way out.
 *
 * It appears **with the mode, not with the first selection**. The mode is now
 * asked for rather than fallen into, so the bar is what confirms it was heard —
 * and it is also the only thing on screen that can end it. Its buttons are
 * withheld until something is picked: five controls that would do nothing to
 * nothing invite the tap that proves it.
 *
 * The bar slides up from the bottom edge and back down, and grows by the
 * button row when the first task is picked. Its sheets are rendered outside
 * the bar, and outside the early return that hides it: picking an option ends
 * selection in the same tick as it closes the sheet, and the sheet has to stay
 * mounted to slide away.
 */
export function BulkActionBar() {
  const selection = useTaskSelection();
  const insets = useSafeAreaInsets();
  const styles = useStyles();
  const { data: projects } = useProjects();
  const [sheet, setSheet] = useState<Sheet>(null);
  // The project the Move sheet ticks, read as it opens. Picking a row ends the
  // selection while the sheet is still sliding away, and a tick worked out from
  // the selection would go with it.
  const [moveFrom, setMoveFrom] = useState<string | null | undefined>(undefined);
  const report = useBulkReport();

  const count = selection.count;
  const active = selection.isActive;
  const { end } = selection;

  // A sheet left open when selection ends some other way must not come back
  // with the next selection.
  useEffect(() => {
    if (!active) setSheet(null);
  }, [active]);

  // Android's back button ends selection mode. An open sheet is a `Modal`, so
  // back reaches its own `onRequestClose` first and closes only the sheet.
  useEffect(() => {
    if (!active) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      end();
      return true;
    });
    return () => sub.remove();
  }, [active, end]);

  const ids = () => [...selection.selectedIds];

  /**
   * Leave selection mode and say what the write did.
   *
   * There is no "are you sure?" before a delete. Undo brings back the same
   * tasks, so asking first would be asking twice, as on a single row.
   */
  const run = (write: Promise<BulkWriteResult>, words: BulkWords) => {
    setSheet(null);
    end();
    report(write, words);
  };

  const pickSchedule = (key: string) => {
    hapticLight();
    if (key === 'remove') {
      run(
        bulkUpdateTasks(ids(), {
          scheduled_date: null,
          scheduled_time: null,
          deadline_date: null,
          deadline_time: null,
        }),
        { done: 'Removed the dates from', verb: 'unschedule' }
      );
      return;
    }
    const date = resolveQuickSchedule(key as QuickScheduleKey);
    run(bulkRescheduleTasks(ids(), date), {
      done: 'Scheduled',
      rest: `for ${dayPhrase(date)}`,
      verb: 'reschedule',
    });
  };

  const pickPriority = (priority: TaskPriority) => {
    hapticLight();
    run(bulkUpdateTasks(ids(), { priority }), {
      done: 'Set',
      rest: `to ${PRIORITY_CONFIG[priority].label}`,
      verb: 'update',
    });
  };

  const openMove = () => {
    setMoveFrom(sharedProjectId(ids().map(cachedTask)));
    setSheet('move');
  };

  const pickProject = (projectId: string | null) => {
    hapticLight();
    const name = projects?.find((p) => p.id === projectId)?.name;
    run(bulkUpdateTasks(ids(), { project_id: projectId }), {
      done: 'Moved',
      rest: projectId ? (name ? `to ${name}` : '') : 'to no project',
      verb: 'move',
    });
  };

  const complete = () => {
    hapticSuccess();
    run(bulkCompleteTasks(ids()), { done: 'Completed', verb: 'complete' });
  };

  const remove = () => {
    hapticMedium();
    run(bulkDeleteTasks(ids()), { done: 'Deleted', verb: 'delete' });
  };

  const scheduleOptions: SheetOption[] = [
    ...SCHEDULE_OPTIONS,
    { key: 'remove', label: 'Remove dates', destructive: true },
  ];
  const priorityOptions: SheetOption[] = PRIORITY_ORDER.map((p) => ({
    key: p,
    label: PRIORITY_CONFIG[p].label,
    color: PRIORITY_CONFIG[p].color,
  }));

  return (
    <>
      {active ? (
        <Animated.View
          // Reanimated's layout animations follow the system Reduce Motion
          // setting by default, so with it on the bar simply appears and goes.
          entering={SlideInDown.duration(220)}
          exiting={SlideOutDown.duration(180)}
          layout={LinearTransition.duration(180)}
          style={[styles.bar, { paddingBottom: insets.bottom + 6 }]}
        >
          <View style={styles.header}>
            <Text style={count > 0 ? styles.count : styles.prompt}>
              {count > 0 ? `${count} selected` : 'Tap tasks to select'}
            </Text>
            <Pressable
              onPress={end}
              accessibilityRole="button"
              style={({ pressed }) => [styles.done, pressed && styles.barBtnPressed]}
            >
              <Text style={styles.doneLabel}>Done</Text>
            </Pressable>
          </View>
          {count > 0 ? (
            <Animated.View
              entering={FadeIn.duration(160)}
              exiting={FadeOut.duration(120)}
              style={styles.actions}
            >
              <BarButton
                icon="calendar-outline"
                label="Schedule"
                onPress={() => setSheet('schedule')}
              />
              <BarButton
                icon="folder-outline"
                label="Move"
                onPress={openMove}
              />
              <BarButton
                icon="flag-outline"
                label="Priority"
                onPress={() => setSheet('priority')}
              />
              <BarButton
                icon="checkmark-done-outline"
                label="Complete"
                onPress={complete}
              />
              <BarButton
                icon="trash-outline"
                label="Delete"
                danger
                onPress={remove}
              />
            </Animated.View>
          ) : null}
        </Animated.View>
      ) : null}

      <OptionSheet
        visible={active && sheet === 'schedule'}
        title="Schedule"
        options={scheduleOptions}
        onPick={pickSchedule}
        onClose={() => setSheet(null)}
      />
      <OptionSheet
        visible={active && sheet === 'priority'}
        title="Priority"
        options={priorityOptions}
        onPick={(key) => pickPriority(key as TaskPriority)}
        onClose={() => setSheet(null)}
      />
      <ProjectPickerSheet
        visible={active && sheet === 'move'}
        projects={projects ?? []}
        selectedId={moveFrom}
        onSelect={pickProject}
        onClose={() => setSheet(null)}
        onCreate={async (name, color) => {
          try {
            return await createProject({ name, color });
          } catch {
            return null;
          }
        }}
      />
    </>
  );
}

const useStyles = makeStyles((c) => ({
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: c.surfaceRaised,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.border,
    shadowColor: c.shadow,
    shadowOffset: { width: 0, height: -3 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    // As tall as the tab bar's own row. Any shorter, and the tops of the tab
    // icons showed above this bar.
    height: TAB_BAR_ROW_HEIGHT,
    paddingLeft: 16,
  },
  count: { fontSize: 14, fontWeight: '700', color: c.accentText },
  // The same slot, in the muted weight an instruction gets rather than the one
  // a count gets — the bar is waiting, not reporting.
  prompt: { fontSize: 14, fontWeight: '500', color: c.textMuted },
  // As tall as the row, so it is a full-size target.
  done: {
    height: '100%',
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: 10,
  },
  doneLabel: { fontSize: 15, fontWeight: '600', color: c.accentText },
  actions: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 6,
  },
  barBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 6,
    borderRadius: 10,
  },
  barBtnPressed: { backgroundColor: c.fill },
  barBtnLabel: { fontSize: 11, fontWeight: '600' },
}));
