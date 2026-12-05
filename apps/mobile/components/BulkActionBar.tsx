import React, { useEffect, useState } from 'react';
import {
  Alert,
  BackHandler,
  Pressable,
  ScrollView,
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
import {
  PRIORITY_CONFIG,
  QUICK_SCHEDULE,
  resolveQuickSchedule,
} from '@do-done/shared';
import type {
  QuickScheduleKey,
  TaskPriority,
  UpdateTaskInput,
} from '@do-done/shared';
import { hapticLight, hapticMedium, hapticSuccess } from '@/lib/haptics';
import {
  bulkCompleteTasks,
  bulkDeleteTasks,
  bulkRescheduleTasks,
  bulkUpdateTasks,
  createProject,
  useProjects,
  type BulkWriteResult,
} from '@/lib/task-queries';
import { useTaskSelection } from '@/lib/task-selection';
import { makeStyles, useColors, useLift } from '@/lib/use-theme';
import { ProjectPickerSheet } from './ProjectPickerSheet';
import { BottomSheet } from './BottomSheet';
import { QuickScheduleIcon } from './PhosphorIcon';

type Sheet = 'schedule' | 'priority' | 'move' | null;

interface Option {
  key: string;
  label: string;
  color?: string;
  destructive?: boolean;
  /** A Phosphor name, drawn where a coloured dot would otherwise sit. The
   *  schedule rows carry one; the priority rows keep their dot, which is the
   *  rank's own colour. */
  icon?: string;
}

const PRIORITY_ORDER: TaskPriority[] = ['p1', 'p2', 'p3', 'p4'];

/**
 * A simple bottom-sheet list of options — the Schedule and Priority pickers for
 * the bulk bar. Mirrors ProjectPickerSheet's presentation.
 */
function OptionSheet({
  visible,
  title,
  options,
  onPick,
  onClose,
}: {
  visible: boolean;
  title: string;
  options: Option[];
  onPick: (key: string) => void;
  onClose: () => void;
}) {
  const styles = useStyles();
  const lift = useLift();
  return (
    <BottomSheet visible={visible} onClose={onClose} style={styles.sheet}>
      <Text style={styles.sheetTitle}>{title}</Text>
      <ScrollView style={styles.sheetList}>
        {options.map((o) => (
          <Pressable
            key={o.key}
            onPress={() => onPick(o.key)}
            style={styles.optionRow}
          >
            {o.icon ? (
              <QuickScheduleIcon icon={o.icon} />
            ) : o.color ? (
              <View style={[styles.optionDot, { backgroundColor: lift(o.color) }]} />
            ) : null}
            <Text
              style={[
                styles.optionLabel,
                o.destructive && styles.optionDestructive,
              ]}
            >
              {o.label}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </BottomSheet>
  );
}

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
   * Run a bulk write and, if part of it didn't land, say so. The rows that
   * failed have already snapped back to their old values by the time this
   * runs — silently swallowing the error left that revert looking like the app
   * had undone the action on its own.
   */
  const report = (verb: string, run: Promise<BulkWriteResult>) => {
    void run
      .then(({ failed }) => {
        if (failed === 0) return;
        Alert.alert(
          `Couldn't ${verb} ${failed} task${failed > 1 ? 's' : ''}`,
          'Those tasks were left unchanged. Check your connection and try again.'
        );
      })
      .catch(() => {});
  };

  const apply = (input: UpdateTaskInput, verb = 'update') => {
    const targets = ids();
    hapticLight();
    report(verb, bulkUpdateTasks(targets, input));
    setSheet(null);
    selection.end();
  };

  const pickSchedule = (key: string) => {
    if (key === 'remove') {
      apply(
        { scheduled_date: null, scheduled_time: null, deadline_date: null, deadline_time: null },
        'unschedule'
      );
      return;
    }
    const targets = ids();
    hapticLight();
    report(
      'reschedule',
      bulkRescheduleTasks(targets, resolveQuickSchedule(key as QuickScheduleKey))
    );
    setSheet(null);
    selection.end();
  };

  const complete = () => {
    const targets = ids();
    hapticSuccess();
    report('complete', bulkCompleteTasks(targets));
    selection.end();
  };

  const confirmDelete = () => {
    const targets = ids();
    Alert.alert(
      `Delete ${targets.length} task${targets.length > 1 ? 's' : ''}?`,
      'This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            hapticMedium();
            report('delete', bulkDeleteTasks(targets));
            selection.end();
          },
        },
      ]
    );
  };

  const scheduleOptions: Option[] = [
    ...QUICK_SCHEDULE.map((q) => ({ key: q.key, label: q.label, icon: q.icon })),
    { key: 'remove', label: 'Remove dates', destructive: true },
  ];
  const priorityOptions: Option[] = PRIORITY_ORDER.map((p) => ({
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
            <Pressable onPress={() => selection.end()} hitSlop={8}>
              <Text style={styles.cancel}>Done</Text>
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
                onPress={() => setSheet('move')}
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
                onPress={confirmDelete}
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
        onPick={(key) => apply({ priority: key as TaskPriority }, 'reprioritize')}
        onClose={() => setSheet(null)}
      />
      <ProjectPickerSheet
        visible={active && sheet === 'move'}
        projects={projects ?? []}
        selectedId={null}
        onSelect={(projectId) => apply({ project_id: projectId }, 'move')}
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
    paddingTop: 8,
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
    paddingHorizontal: 16,
    paddingBottom: 6,
  },
  count: { fontSize: 14, fontWeight: '700', color: c.accentText },
  // The same slot, in the muted weight an instruction gets rather than the one
  // a count gets — the bar is waiting, not reporting.
  prompt: { fontSize: 14, fontWeight: '500', color: c.textMuted },
  cancel: { fontSize: 14, fontWeight: '600', color: c.accentText },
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

  // BottomSheet draws the grabber, the background and the bottom padding.
  sheet: { paddingHorizontal: 16 },
  sheetTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: c.textFaint,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  sheetList: { maxHeight: 360 },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 13,
    paddingHorizontal: 8,
    borderRadius: 10,
  },
  optionDot: { width: 10, height: 10, borderRadius: 5 },
  optionLabel: { flex: 1, fontSize: 15, fontWeight: '500', color: c.text },
  optionDestructive: { color: c.danger },
}));
