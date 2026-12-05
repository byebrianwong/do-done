import React, { useMemo, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  SectionList,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import TaskItem from '@/components/TaskItem';
import {
  SectionCount,
  useSectionHeaderStyles,
} from '@/components/SectionHeader';
import DisplaySheet from '@/components/DisplaySheet';
import GroupedTaskList from '@/components/GroupedTaskList';
import { ListActionsMenu } from '@/components/ListActionsMenu';
import {
  ListError,
  ListSkeleton,
  UpdatingBar,
} from '@/components/ListPlaceholder';
import { useCompletedTasks, useProjects } from '@/lib/task-queries';
import { useRefreshOnFocus, usePullToRefresh } from '@/lib/query-client';
import { useDisplayConfig } from '@/lib/use-display-config';
import { useListLoadState } from '@/lib/list-load-state';
import { makeStyles, useColors } from '@/lib/use-theme';
import { filterByConfig, sortTasks, type Task } from '@do-done/shared';

type Section = { title: string; data: Task[] };

function groupByDay(tasks: Task[]): Section[] {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const weekStart = new Date(today);
  weekStart.setDate(today.getDate() - 7);

  const buckets = {
    today: [] as Task[],
    yesterday: [] as Task[],
    week: [] as Task[],
    earlier: [] as Task[],
  };
  for (const t of tasks) {
    if (!t.completed_at) {
      buckets.earlier.push(t);
      continue;
    }
    const d = new Date(t.completed_at);
    d.setHours(0, 0, 0, 0);
    if (d.getTime() === today.getTime()) buckets.today.push(t);
    else if (d.getTime() === yesterday.getTime()) buckets.yesterday.push(t);
    else if (d >= weekStart) buckets.week.push(t);
    else buckets.earlier.push(t);
  }
  const out: Section[] = [];
  if (buckets.today.length) out.push({ title: 'Today', data: buckets.today });
  if (buckets.yesterday.length)
    out.push({ title: 'Yesterday', data: buckets.yesterday });
  if (buckets.week.length) out.push({ title: 'This week', data: buckets.week });
  if (buckets.earlier.length)
    out.push({ title: 'Earlier', data: buckets.earlier });
  return out;
}

/**
 * A finished list, in day buckets.
 *
 * Grouping by the day something was finished is the reading this screen exists
 * for, and the Display engine has no axis for it — `completed_at` is a sort
 * field, not a group key. So this follows Upcoming's shape: under the view's
 * own grouping the bespoke buckets render, and picking any *other* grouping
 * hands the list to `GroupedTaskList`. Either way the config's filters run
 * first, which is what gives this screen "Show subtasks" — a parent whose six
 * steps were ticked off together otherwise buries the rest of the day.
 */
export default function CompletedScreen() {
  const styles = useStyles();
  const sectionHeaderStyles = useSectionHeaderStyles();
  const c = useColors();
  const completedQuery = useCompletedTasks();
  const { data: tasks = [], refetch } = completedQuery;
  const loadState = useListLoadState(completedQuery);
  // Names and colours only. The counts query changes on every tick, which
  // would hand `applyDisplay` a new project list each time.
  const { data: projects } = useProjects();
  const [showDisplay, setShowDisplay] = useState(false);
  const { config, setConfig, reset, isDefault } = useDisplayConfig('completed');
  useRefreshOnFocus(completedQuery);
  const { refreshing, onRefresh } = usePullToRefresh(refetch);

  const projectList = useMemo(
    () => (projects ?? []).map((p) => ({ id: p.id, name: p.name, color: p.color })),
    [projects]
  );

  const availableTags = useMemo(() => {
    const set = new Set<string>();
    for (const t of tasks) for (const tag of t.tags) set.add(tag);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [tasks]);

  const curated = config.group === 'none';
  // Sorted before bucketing rather than inside it, so the Sort pills order the
  // rows within each day and `groupByDay` stays a pure bucketing pass.
  const sections = useMemo(
    () => groupByDay(sortTasks(filterByConfig(tasks, config), config.sort)),
    [tasks, config]
  );

  const empty = loadState.showSkeleton ? (
    <ListSkeleton rows={4} />
  ) : loadState.showError ? (
    <ListError onRetry={refetch} />
  ) : (
    <View style={styles.empty}>
      <Text style={styles.emptyText}>
        Nothing here yet — complete a task and it’ll land here.
      </Text>
    </View>
  );

  const refresh = (
    <RefreshControl
      refreshing={refreshing}
      onRefresh={onRefresh}
      tintColor={c.accent}
    />
  );

  return (
    <View style={styles.container}>
      <Stack.Screen
        options={{
          title: 'Completed',
          headerRight: () => (
            <View style={styles.headerActions}>
              <Pressable
                onPress={() => setShowDisplay(true)}
                hitSlop={8}
                style={styles.iconBtn}
              >
                <Ionicons name="options-outline" size={22} color={c.accent} />
                {!isDefault ? <View style={styles.activeDot} /> : null}
              </Pressable>
              <ListActionsMenu />
            </View>
          ),
        }}
      />
      <UpdatingBar visible={loadState.showUpdating} />
      {curated ? (
        <SectionList
          sections={sections}
          keyExtractor={(t) => t.id}
          // Reopening is the one way a row leaves this list, so it plays
          // the move exit before the cache drops it.
          renderItem={({ item }) => (
            <TaskItem task={item} keepsCompleted dropsReopened />
          )}
          renderSectionHeader={({ section: { title, data } }) => (
            <View style={sectionHeaderStyles.container}>
              <Text style={sectionHeaderStyles.text} numberOfLines={1}>
                {title}
              </Text>
              <SectionCount value={data.length} />
            </View>
          )}
          ListEmptyComponent={empty}
          refreshControl={refresh}
          stickySectionHeadersEnabled
        />
      ) : (
        <GroupedTaskList
          tasks={tasks}
          projects={projectList}
          config={config}
          onConfigChange={setConfig}
          dropsReopened
          refreshControl={refresh}
          ListEmptyComponent={empty}
        />
      )}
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
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 2 },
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
  empty: { padding: 32, alignItems: 'center' },
  emptyText: { color: c.textFaint, fontSize: 14, textAlign: 'center' },
}));
