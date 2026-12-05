import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  Platform,
  Pressable,
  FlatList,
  RefreshControl,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Project } from '@do-done/shared';
import {
  ALL_SHOPPING_ID,
  ALL_SHOPPING_NAME,
  allShoppingCounts,
  isShoppingList,
  listSubline,
  offersAllShopping,
} from '@do-done/shared';

import { useLists, useListCounts } from '@/lib/list-queries';
import { useTabBarScrollSync } from '@/lib/tab-bar-minimize';
import { usePullToRefresh, useRefreshOnFocus } from '@/lib/query-client';
import { useScreenActive } from '@/lib/screen-activity';
import { useListLoadState } from '@/lib/list-load-state';
import { makeStyles, useColors, useLift } from '@/lib/use-theme';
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
import {
  pinAllShoppingShortcut,
  pinListShortcut,
  scheduleListShortcutSync,
} from '@/lib/list-shortcuts';
import { useUndoToast } from '@/components/UndoToast';
import {
  ListError,
  ListSkeleton,
  UpdatingBar,
} from '@/components/ListPlaceholder';
import { openProjectForm } from '@/components/ProjectFormSheet';
import { ProjectIcon } from '@/components/ProjectIcon';
import QuickAddButton from '@/components/QuickAddButton';

export default function ListsScreen() {
  const styles = useStyles();
  const c = useColors();
  const lift = useLift();
  // Off view, its lists go inactive rather than refetching on every write.
  // See lib/screen-activity.ts.
  const active = useScreenActive();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const listsQuery = useLists({ subscribed: active });
  const { data: lists, refetch } = listsQuery;
  const { data: counts } = useListCounts({ subscribed: active });
  const loadState = useListLoadState(listsQuery);
  useRefreshOnFocus(listsQuery);
  const { refreshing, onRefresh } = usePullToRefresh(refetch);
  // Not a `SectionedDraggableList`, so it drives the minimizing tab bar and
  // reserves its height itself.
  const tabBar = useTabBarScrollSync();
  const toast = useUndoToast();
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
    if (hasResumeTried('lists')) return;
    const timer = setTimeout(() => setGaveUp(true), RESUME_HOLD_MAX_MS);
    return () => clearTimeout(timer);
  }, []);

  // Every id this tab can reopen, or null while they load. "All shopping"
  // counts while it is offered. Below two shopping lists the row is gone, so a
  // memory of it falls back to the index like a deleted list's would.
  const knownIds = useMemo(
    () =>
      lists
        ? [
            ...lists.map((l) => l.id),
            ...(offersAllShopping(lists) ? [ALL_SHOPPING_ID] : []),
          ]
        : null,
    [lists]
  );
  const blank = holdIndexBlank({
    remembered,
    known: knownIds,
    alreadyTried: hasResumeTried('lists'),
    failed: loadState.showError,
    gaveUp,
  });

  // Re-read on every focus rather than once at mount: the detail screen writes
  // the memory, so a value read at mount is stale the moment we come back.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      setFocused(true);
      loadResume('lists')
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

  // The tab opens on the list you were last in. What to do is a pure function
  // so the node suite can cover it — see `lib/tab-resume.ts`.
  useEffect(() => {
    if (!focused || remembered === undefined) return;
    const decision = resumeDecision({
      remembered,
      known: knownIds,
      alreadyTried: hasResumeTried('lists'),
    });
    if (decision.action === 'wait') return;
    markResumeTried('lists');
    if (decision.action === 'open') {
      // With no animation while the index is still blank, so the tab opens
      // on the list rather than on the index with the list sliding over it.
      router.push(resumePath('lists', decision.id, blank) as never);
      // Unknown again until the next focus re-reads it: a refetch landing
      // while the detail is up would otherwise re-decide, see `alreadyTried`,
      // and wipe the memory that detail has just written.
      setRemembered(undefined);
    } else if (decision.action === 'forget') {
      // Backing out to the index is itself a visit, so the index becomes what
      // this tab opens on next time.
      setRemembered(null);
      saveResume('lists', null);
      // And the launcher's quick action goes back to its no-memory answer, for
      // the reason the detail screen syncs on focus: the two must agree.
      scheduleListShortcutSync();
    }
  }, [focused, remembered, knownIds, blank, router]);

  /**
   * Put this list on the home screen as its own icon.
   *
   * The confirmation is Android's own "Add to home screen" dialog, so there is
   * nothing to say when the request goes through — and nothing that *could* be
   * said honestly, since the system never reports whether the user accepted.
   * Only the two failures speak.
   */
  const pin = useCallback(
    async (list: Project) => {
      const result = await pinListShortcut(list);
      if (result === 'unsupported') {
        toast.show({ message: 'This launcher cannot add shortcuts' });
      } else if (result === 'failed') {
        toast.show({ message: `Could not add ${list.name} to the home screen` });
      }
    },
    [toast]
  );

  /** The same as `pin`, for the combined view. */
  const pinCombined = useCallback(async () => {
    const result = await pinAllShoppingShortcut();
    if (result === 'unsupported') {
      toast.show({ message: 'This launcher cannot add shortcuts' });
    } else if (result === 'failed') {
      toast.show({
        message: `Could not add ${ALL_SHOPPING_NAME} to the home screen`,
      });
    }
  }, [toast]);

  /*
    "All shopping" heads the list once there are two shopping lists to combine.
    With one it would be that list again under a second name.

    A row above the lists rather than a list among them: it is not draggable,
    not editable and not deletable, and its count is the sum of the rows below.
  */
  const allShopping =
    lists && offersAllShopping(lists) ? (
      <Pressable
        onPress={() => {
          // Same reason as a list row: opening one by hand spends the restore.
          markResumeTried('lists');
          router.push(`/lists/${ALL_SHOPPING_ID}` as never);
        }}
        onLongPress={
          Platform.OS === 'android' ? () => void pinCombined() : undefined
        }
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        accessibilityRole="button"
      >
        <View style={[styles.ring, { backgroundColor: c.accentFill }]}>
          <Ionicons name="cart" size={14} color={c.onAccent} />
        </View>
        <View style={styles.info}>
          <Text style={styles.name}>{ALL_SHOPPING_NAME}</Text>
          <Text style={styles.sub}>
            {listSubline(allShoppingCounts(lists, counts ?? new Map()))}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={c.borderStrong} />
      </Pressable>
    ) : null;

  const renderItem = ({ item }: { item: Project }) => {
    const count = counts?.get(item.id) ?? { open: 0, got: 0 };
    return (
      <Pressable
        onPress={() => {
          // Opening one by hand spends the restore's turn. Without this, an
          // account whose lists hadn't loaded yet would still be holding an
          // unused restore, and popping back here would bounce straight into
          // the list the user had just left.
          markResumeTried('lists');
          router.push(`/lists/${item.id}` as never);
        }}
        /*
          Undefined off Android, not a no-op. A Pressable carrying an
          onLongPress swallows the press that would otherwise have fired
          onPress, so a slow tap on an iPhone would open nothing at all. Same
          rule as `rowLongPressAction` in lib/row-gesture.ts.

          The button for this is in the list's edit sheet; the hold is the
          shortcut for someone who already knows, which is why nothing on the
          row advertises it.
        */
        onLongPress={
          Platform.OS === 'android' ? () => void pin(item) : undefined
        }
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      >
        <View style={[styles.ring, { backgroundColor: lift(item.color) }]}>
          <ProjectIcon icon={item.icon} size={13} color={c.onAccent} />
        </View>
        <View style={styles.info}>
          <Text style={styles.name}>{item.name}</Text>
          {/* Shared with web, so "Nothing on it" can't become "0 items" here. */}
          <Text style={styles.sub}>
            {listSubline(count, { shopping: isShoppingList(item) })}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={c.borderStrong} />
      </Pressable>
    );
  };

  // Nothing yet: the remembered list may be about to cover this screen.
  if (blank) return <View style={styles.container} />;

  return (
    <View style={styles.container}>
      {/* An in-content bar rather than the stack's native header: this is a
          tab root now, and it has to match the three beside it. */}
      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
        {/* As tall as the buttons in the other tabs' title bars, so the title
            does not move when switching tabs. */}
        <View style={styles.titleSlot}>
          <Text style={styles.topTitle}>Lists</Text>
        </View>
      </View>
      <UpdatingBar visible={loadState.showUpdating} />

      <FlatList
        data={lists ?? []}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        ListHeaderComponent={allShopping}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={c.accent}
          />
        }
        ListEmptyComponent={
          loadState.showSkeleton ? (
            <ListSkeleton rows={3} variant="cards" />
          ) : loadState.showError ? (
            <ListError onRetry={refetch} />
          ) : (
            <View style={styles.empty}>
              <Text style={styles.emptyText}>No lists yet</Text>
              <Text style={styles.emptyHint}>
                Groceries, the hardware store, a packing list. Kept out of
                your tasks.
              </Text>
            </View>
          )
        }
        // The bar floats over the screen, so the last list has to be able to
        // scroll clear of it. See `useTabBarScrollSync`. The 96 also clears
        // the plus button, as on the task screens.
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: 96 + tabBar.contentInset },
        ]}
        onScroll={(e) =>
          tabBar.onScrollOffsetChange?.(e.nativeEvent.contentOffset.y)
        }
        onContentSizeChange={tabBar.onContentSizeChange}
        onLayout={tabBar.onListLayout}
        onScrollBeginDrag={() => tabBar.setDragging(true)}
        onScrollEndDrag={() => tabBar.setDragging(false)}
        scrollEventThrottle={16}
      />

      {/* The same plus button the task screens add with, in the same corner.
          It used to be a + in the title bar, while tasks and list items were
          added from the bottom-right corner. */}
      <QuickAddButton
        accessibilityLabel="New list"
        onPress={() => openProjectForm({ kind: 'list' })}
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
  titleSlot: { height: 36, justifyContent: 'center' },
  topTitle: { fontSize: 22, fontWeight: '700', color: c.text },
  listContent: { paddingTop: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: c.surface,
    marginHorizontal: 12,
    marginBottom: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12,
  },
  pressed: { opacity: 0.7 },
  ring: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  info: { flex: 1, gap: 2 },
  name: { fontSize: 15, fontWeight: '600', color: c.text },
  sub: { fontSize: 12, color: c.textMuted },
  empty: { alignItems: 'center', paddingTop: 64, paddingHorizontal: 32 },
  // On the screen's background, so textTertiary rather than textMuted.
  emptyText: { fontSize: 15, fontWeight: '600', color: c.textTertiary },
  emptyHint: {
    marginTop: 6,
    fontSize: 13,
    color: c.textFaint,
    textAlign: 'center',
    lineHeight: 19,
  },
}));
