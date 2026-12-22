import React, { useCallback, useMemo, useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { TasksTitle } from '@/components/SwapTitle';
import QuickAddButton from '@/components/QuickAddButton';
import TaskEditModalV2 from '@/components/TaskEditModalV2';
import DisplaySheet from '@/components/DisplaySheet';
import GroupedTaskList from '@/components/GroupedTaskList';
import { ListActionsMenu } from '@/components/ListActionsMenu';
import { DisplayButton, HeaderButton, ScreenHeader } from '@/components/ScreenHeader';
import {
  ListError,
  ListSkeleton,
  UpdatingBar,
} from '@/components/ListPlaceholder';
import {
  invalidateTasks,
  useAllTasks,
} from '@/lib/task-queries';
import { useRefreshOnFocus, usePullToRefresh } from '@/lib/query-client';
import { useScreenActive } from '@/lib/screen-activity';
import { useDisplayProjects } from '@/lib/display-projects';
import { useDisplayConfig } from '@/lib/use-display-config';
import { makeStyles, useColors } from '@/lib/use-theme';
import { useListLoadState } from '@/lib/list-load-state';
import type { Task } from '@do-done/shared';

export function AllView() {
  // Off view, its lists go inactive rather than refetching on every write.
  // See lib/screen-activity.ts.
  const active = useScreenActive();
  const styles = useStyles();
  const c = useColors();
  const router = useRouter();
  const tasksQuery = useAllTasks({ subscribed: active });
  const { data: tasks = [], refetch } = tasksQuery;
  const loadState = useListLoadState(tasksQuery);
  const projectList = useDisplayProjects();
  const [editing, setEditing] = useState<Task | null>(null);
  const [showDisplay, setShowDisplay] = useState(false);
  const { config, setConfig, reset, isDefault } = useDisplayConfig('all');
  useRefreshOnFocus(tasksQuery);
  const { refreshing, onRefresh } = usePullToRefresh(refetch);

  const handlePress = useCallback((t: Task) => setEditing(t), []);

  const availableTags = useMemo(() => {
    const set = new Set<string>();
    for (const t of tasks) for (const tag of t.tags) set.add(tag);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [tasks]);

  // Memoised so the list does not see a new element on every render.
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
        <Text style={styles.emptyText}>No tasks yet</Text>
        <Text style={styles.emptyHint}>Tap + to add one.</Text>
      </View>
    ),
    [styles]
  );

  return (
    <View style={styles.container}>
      <ScreenHeader title={<TasksTitle />}>
        <DisplayButton isDefault={isDefault} onPress={() => setShowDisplay(true)} />
        <HeaderButton
          icon="search"
          label="Search"
          onPress={() => router.push('/search' as never)}
        />
        <ListActionsMenu />
      </ScreenHeader>
      <UpdatingBar visible={loadState.showUpdating} />

      {loadState.showSkeleton ? (
        <ListSkeleton rows={6} />
      ) : loadState.showError ? (
        <ListError onRetry={refetch} />
      ) : (
        <GroupedTaskList
          tasks={tasks}
          projects={projectList}
          config={config}
          onConfigChange={setConfig}
          onTaskPress={handlePress}
          refreshControl={refreshControl}
          // Without this the screen is a stack of "(0)" status headers: the
          // grouping emits its columns as drop targets whether or not anything
          // is in them, and there is nothing to drag into them here.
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
}));
