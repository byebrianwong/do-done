import React, { useCallback, useMemo, useState } from 'react';
import {
  RefreshControl,
  Text,
  View,
} from 'react-native';
import {
  Stack,
  useFocusEffect,
  useLocalSearchParams,
  useRouter,
} from 'expo-router';

import QuickAddButton from '@/components/QuickAddButton';
import TaskEditModalV2 from '@/components/TaskEditModalV2';
import DisplaySheet from '@/components/DisplaySheet';
import GroupedTaskList from '@/components/GroupedTaskList';
import { ListActionsMenu } from '@/components/ListActionsMenu';
import { DisplayButton, HeaderActions } from '@/components/ScreenHeader';
import {
  ListError,
  ListSkeleton,
  UpdatingBar,
} from '@/components/ListPlaceholder';
import {
  invalidateTasks,
  useProject,
  useProjectTasks,
} from '@/lib/task-queries';
import { useRefreshOnFocus, usePullToRefresh } from '@/lib/query-client';
import { useScreenActive } from '@/lib/screen-activity';
import { saveResume } from '@/lib/tab-resume';
import { useResumeArrival } from '@/lib/use-resume-arrival';
import { useDisplayProjects } from '@/lib/display-projects';
import { useDisplayConfig } from '@/lib/use-display-config';
import { useListLoadState } from '@/lib/list-load-state';
import { makeStyles, useColors, useLift } from '@/lib/use-theme';
import type { Task } from '@do-done/shared';
import { ProjectIcon } from '@/components/ProjectIcon';
import { openProjectForm } from '@/components/ProjectFormSheet';

export default function ProjectDetailScreen() {
  const styles = useStyles();
  const c = useColors();
  const lift = useLift();
  // Off view, its lists go inactive rather than refetching on every write.
  // See lib/screen-activity.ts.
  const active = useScreenActive();
  const { id } = useLocalSearchParams<{ id: string }>();
  useResumeArrival();
  const projectId = id ?? '';

  const router = useRouter();
  const { data: project } = useProject(projectId, { subscribed: active });
  const tasksQuery = useProjectTasks(projectId, { subscribed: active });
  const { data: tasks = [], refetch } = tasksQuery;
  const loadState = useListLoadState(tasksQuery);
  const projectList = useDisplayProjects();
  useRefreshOnFocus(tasksQuery);
  const { refreshing, onRefresh } = usePullToRefresh(refetch);

  // What the Projects tab opens on next time — see `lib/tab-resume.ts`.
  useFocusEffect(
    useCallback(() => {
      saveResume('projects', projectId);
    }, [projectId])
  );

  const [editing, setEditing] = useState<Task | null>(null);
  const [showDisplay, setShowDisplay] = useState(false);
  const { config, setConfig, reset, isDefault } = useDisplayConfig('project');
  const handlePress = useCallback((t: Task) => setEditing(t), []);

  const availableTags = useMemo(() => {
    const set = new Set<string>();
    for (const t of tasks) for (const tag of t.tags) set.add(tag);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [tasks]);

  // The whole project is on this screen, so "is this the last one" is just the
  // count of everything still open in it.
  const openInProject = useMemo(
    () =>
      tasks.filter((t) => t.status !== 'done' && t.status !== 'cancelled')
        .length,
    [tasks]
  );

  // Memoised so the list does not see a new element on every render.
  const refreshControl = useMemo(
    () => (
      <RefreshControl
        refreshing={refreshing}
        onRefresh={onRefresh}
        tintColor={c.accent}
      />
    ),
    [refreshing, onRefresh, c]
  );
  const emptyState = useMemo(
    () =>
      loadState.showSkeleton ? (
        <ListSkeleton rows={4} />
      ) : loadState.showError ? (
        <ListError onRetry={refetch} />
      ) : (
        <View style={styles.empty}>
          <Text style={styles.emptyText}>No tasks in this project yet</Text>
          <Text style={styles.emptyHint}>Tap + to add one.</Text>
        </View>
      ),
    [loadState.showSkeleton, loadState.showError, refetch, styles]
  );

  const title = project?.name ?? 'Project';

  return (
    <View style={styles.container}>
      <Stack.Screen
        options={{
          title,
          headerTitle: () => (
            <View style={styles.headerTitle}>
              {project?.icon ? (
                <ProjectIcon
                  icon={project.icon}
                  size={17}
                  color={lift(project.color)}
                />
              ) : project ? (
                <View
                  style={[
                    styles.headerDot,
                    { backgroundColor: lift(project.color) },
                  ]}
                />
              ) : null}
              <Text style={styles.headerText}>{title}</Text>
            </View>
          ),
          headerRight: () => (
            <HeaderActions>
              <DisplayButton
                isDefault={isDefault}
                onPress={() => setShowDisplay(true)}
              />
              {/* A project's name, colour and icon were only settable at the
                  moment it was created, and there was no way to delete one
                  from the phone at all. This is the way back to all three.

                  It sits in the ⋯ rather than getting its own pencil, which is
                  what the list screen uses: that screen has no menu to put it
                  in, and this header already spends two slots. A rare action
                  belongs behind the menu that exists for rare actions. */}
              <ListActionsMenu
                actions={[
                  {
                    key: 'edit',
                    label: 'Edit project',
                    icon: 'create-outline',
                    // Not before the row has loaded: with no project the form
                    // would open as "New project".
                    onPress: () => {
                      if (!project) return;
                      openProjectForm({
                        project,
                        // The deleted project is this screen, so there is
                        // nothing left to show. The Projects tab's memory
                        // still points at it; `resumeDecision` checks the
                        // stored id against the projects that exist and falls
                        // back to the index, so it does not need clearing.
                        onDeleted: () => router.back(),
                      });
                    },
                  },
                ]}
              />
            </HeaderActions>
          ),
        }}
      />
      <UpdatingBar visible={loadState.showUpdating} />
      <GroupedTaskList
        tasks={tasks}
        projects={projectList}
        config={config}
        onConfigChange={setConfig}
        onTaskPress={handlePress}
        // Every row here belongs to the project in the title bar, so the
        // subline saying so on all of them would be pure repetition — and the
        // project's remaining work is the one count that answers both
        // celebration rules on this screen.
        hideProject
        hideEmptyGroups
        openInProject={openInProject}
        refreshControl={refreshControl}
        ListEmptyComponent={emptyState}
        contentContainerStyle={styles.listContent}
      />
      <QuickAddButton defaultStatus="not_started" projectId={projectId} />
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
      <TaskEditModalV2
        task={editing}
        visible={editing !== null}
        onClose={() => setEditing(null)}
        onSaved={invalidateTasks}
      />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  container: { flex: 1, backgroundColor: c.background },
  headerTitle: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headerIcon: { fontSize: 16 },
  headerDot: { width: 12, height: 12, borderRadius: 6 },
  headerText: { fontSize: 17, fontWeight: '700', color: c.text },
  listContent: { paddingBottom: 96, flexGrow: 1 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: 80 },
  // On the screen's background, so textTertiary rather than textMuted.
  emptyText: { fontSize: 16, color: c.textTertiary, fontWeight: '600' },
  emptyHint: { fontSize: 13, color: c.textFaint, marginTop: 4 },
}));
