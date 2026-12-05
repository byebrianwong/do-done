import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet, RefreshControl } from 'react-native';
import DraggableFlatList, {
  ScaleDecorator,
  type RenderItemParams,
} from 'react-native-draggable-flatlist';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Project } from '@do-done/shared';
import { splitProjects } from '@do-done/shared';

import { useProjectsWithCounts, reorderProjects } from '@/lib/task-queries';
import { useRefreshOnFocus, usePullToRefresh } from '@/lib/query-client';
import { useScreenActive } from '@/lib/screen-activity';
import { useListLoadState } from '@/lib/list-load-state';
import { makeStyles, useColors, useLift } from '@/lib/use-theme';
import { openProjectForm } from '@/components/ProjectFormSheet';
import QuickAddButton from '@/components/QuickAddButton';
import {
  ListError,
  ListSkeleton,
  UpdatingBar,
} from '@/components/ListPlaceholder';
import { ProjectIcon } from '@/components/ProjectIcon';
import { useTabBarScrollSync } from '@/lib/tab-bar-minimize';
import {
  RESUME_HOLD_MAX_MS,
  hasResumeTried,
  holdIndexBlank,
  loadResume,
  markResumeTried,
  resumeDecision,
  resumePath,
  saveResume,
} from '@/lib/tab-resume';

type ProjectRow = Project & { task_count: number; open_count: number };

export default function ProjectsScreen() {
  const styles = useStyles();
  const c = useColors();
  const lift = useLift();
  // Off view, its lists go inactive rather than refetching on every write.
  // See lib/screen-activity.ts.
  const active = useScreenActive();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const projectsQuery = useProjectsWithCounts({ subscribed: active });
  const { data: projects = [], refetch } = projectsQuery;
  const loadState = useListLoadState(projectsQuery);
  useRefreshOnFocus(projectsQuery);
  const { refreshing, onRefresh } = usePullToRefresh(refetch);
  // This is the one tab that doesn't go through `SectionedDraggableList`, so
  // it drives the minimizing tab bar itself.
  const tabBar = useTabBarScrollSync();

  // Local copy so a drag reorders instantly; re-seeded whenever the server list
  // changes (a create, a reconcile after reorder, another device's edit).
  const [ordered, setOrdered] = useState<ProjectRow[]>(projects);

  // Shopping lists have their own tab and are dropped from this one entirely.
  // Left in, every one of them would read "0 open": their items are excluded
  // from the counts by the same rule that keeps them out of Today.
  const workProjects = useMemo(
    () => splitProjects(projects).projects,
    [projects]
  );

  const [remembered, setRemembered] = useState<string | null | undefined>(
    undefined
  );
  // Only the focused index may decide. A row tapped by hand blurs this screen
  // while the ids may still be arriving, and an ungated decision would then
  // push a second detail on top of the one the user just opened.
  const [focused, setFocused] = useState(false);
  // Set once the index has waited long enough for the restore to decide, after
  // which it draws whatever happens. See `holdIndexBlank`.
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    if (hasResumeTried('projects')) return;
    const timer = setTimeout(() => setGaveUp(true), RESUME_HOLD_MAX_MS);
    return () => clearTimeout(timer);
  }, []);

  const knownIds = useMemo(
    () => (projectsQuery.data ? workProjects.map((p) => p.id) : null),
    [projectsQuery.data, workProjects]
  );
  const blank = holdIndexBlank({
    remembered,
    known: knownIds,
    alreadyTried: hasResumeTried('projects'),
    failed: loadState.showError,
    gaveUp,
  });

  // Re-read on every focus: the detail screen writes the memory, so a value
  // read at mount is stale the moment we come back.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      setFocused(true);
      loadResume('projects')
        .then((id) => {
          if (!cancelled) setRemembered(id);
        })
        .catch(() => {
          if (!cancelled) setRemembered(null);
        });
      return () => {
        cancelled = true;
        setFocused(false);
      };
    }, [])
  );

  // The tab opens on the project you were last in — see `lib/tab-resume.ts`.
  useEffect(() => {
    if (!focused || remembered === undefined) return;
    const decision = resumeDecision({
      remembered,
      known: knownIds,
      alreadyTried: hasResumeTried('projects'),
    });
    if (decision.action === 'wait') return;
    markResumeTried('projects');
    if (decision.action === 'open') {
      // With no animation while the index is still blank — see the Lists tab.
      router.push(resumePath('projects', decision.id, blank) as never);
      // Unknown again until the next focus re-reads it: a refetch landing
      // while the detail is up would otherwise re-decide, see `alreadyTried`,
      // and wipe the memory that detail has just written.
      setRemembered(undefined);
    } else if (decision.action === 'forget') {
      setRemembered(null);
      saveResume('projects', null);
    }
  }, [focused, remembered, knownIds, blank, router]);

  const sig = workProjects.map((p) => `${p.id}:${p.sort_order}`).join(',');
  useEffect(() => {
    setOrdered(workProjects);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  const handleDragEnd = ({ data }: { data: ProjectRow[] }) => {
    tabBar.setDragging(false);
    setOrdered(data); // optimistic
    reorderProjects(data.map((p) => p.id)).catch(() => {
      setOrdered(workProjects); // rollback to server truth
    });
  };

  const renderItem = ({
    item,
    drag,
    isActive,
  }: RenderItemParams<ProjectRow>) => (
    <ScaleDecorator>
      <Pressable
        onPress={() => {
          // Opening one by hand spends the restore's turn — see the same
          // guard on the Lists tab.
          markResumeTried('projects');
          router.push(`/projects/${item.id}` as never);
        }}
        onLongPress={drag}
        delayLongPress={180}
        disabled={isActive}
        style={({ pressed }) => [
          styles.projectRow,
          (pressed || isActive) && styles.pressed,
        ]}
      >
        <View
          style={[styles.colorDot, { backgroundColor: lift(item.color) }]}
        />
        <View style={styles.info}>
          <View style={styles.nameRow}>
            <ProjectIcon icon={item.icon} size={15} color={lift(item.color)} />
            <Text style={styles.projectName}>{item.name}</Text>
          </View>
          <Text style={styles.taskCount}>
            {item.open_count} open
            {item.task_count > item.open_count
              ? ` · ${item.task_count - item.open_count} done`
              : ''}
          </Text>
        </View>
        {/* Long-press anywhere on the row to drag; this is the visual cue. */}
        <Ionicons name="reorder-three" size={22} color={c.borderStrong} />
      </Pressable>
    </ScaleDecorator>
  );

  // Nothing yet: the remembered project may be about to cover this screen.
  if (blank) return <View style={styles.container} />;

  return (
    <View style={styles.container}>
      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
        <Text style={styles.topTitle}>Projects</Text>
        <View style={styles.topActions}>
          {/* The other way the user's work is grouped. Settings also lists
              Tags, but nobody looks for a browse surface in Settings — this
              is the tab where "show me everything filed under X" lives. */}
          <Pressable
            onPress={() => router.push('/tags' as never)}
            hitSlop={10}
            style={styles.topBtn}
            accessibilityLabel="Tags"
          >
            <Ionicons name="pricetags-outline" size={19} color={c.accent} />
          </Pressable>
        </View>
      </View>
      <UpdatingBar visible={loadState.showUpdating} />

      <DraggableFlatList
        data={ordered}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        onDragEnd={handleDragEnd}
        onDragBegin={() => tabBar.setDragging(true)}
        onScrollOffsetChange={tabBar.onScrollOffsetChange}
        onContentSizeChange={tabBar.onContentSizeChange}
        onLayout={tabBar.onListLayout}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={c.accent}
          />
        }
        ListEmptyComponent={
          loadState.showSkeleton ? (
            <ListSkeleton rows={4} header={false} />
          ) : loadState.showError ? (
            <ListError onRetry={refetch} />
          ) : (
            <View style={styles.empty}>
              <Text style={styles.emptyText}>No projects yet</Text>
              <Text style={styles.emptyHint}>
                Tap + to create your first project
              </Text>
            </View>
          )
        }
        // The bar floats over the screen, so the last project has to be able
        // to scroll clear of it. See `useTabBarScrollSync`. The 96 also
        // clears the plus button, as on the task screens.
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: 96 + tabBar.contentInset },
        ]}
      />

      {/* The same plus button the task screens add with. See the Lists tab. */}
      <QuickAddButton
        accessibilityLabel="New project"
        onPress={() => openProjectForm()}
      />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  container: {
    flex: 1,
    backgroundColor: c.background,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 4,
  },
  topTitle: { fontSize: 22, fontWeight: '700', color: c.text },
  topActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  topBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accentSoft,
  },
  listContent: {
    paddingTop: 8,
    // Bottom padding is applied at the call site, where the floating tab bar's
    // height is known.
    flexGrow: 1,
  },
  projectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: c.surface,
    paddingVertical: 16,
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
  },
  pressed: {
    opacity: 0.7,
    backgroundColor: c.surfaceMuted,
  },
  colorDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    marginRight: 14,
  },
  info: {
    flex: 1,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  icon: {
    fontSize: 15,
  },
  projectName: {
    fontSize: 16,
    fontWeight: '600',
    color: c.text,
  },
  taskCount: {
    fontSize: 13,
    color: c.textMuted,
    marginTop: 2,
  },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 80,
  },
  // On the screen's background, so textTertiary rather than textMuted.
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
}));
