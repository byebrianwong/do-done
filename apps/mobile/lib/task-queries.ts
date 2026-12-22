/**
 * TanStack Query layer for tasks + projects (Phase 0.3 of the mobile roadmap).
 *
 * One shared, normalized cache replaces the old per-screen `useState` +
 * fetch-on-focus pattern, so tabs share data, refetches dedupe, and mutations
 * patch the cache optimistically instead of every screen reloading its full
 * list. Optimistic patches are best-effort; the `onSettled` invalidate is the
 * safety net that reconciles against server truth.
 *
 * NOTE: only call these hooks inside the QueryClientProvider (the in-app tree
 * under app/_layout.tsx). The home-screen widget activity (quick-add-root.tsx)
 * is a separate React root with no provider — it must keep using getTasksApi()
 * directly.
 */

import { useSyncExternalStore } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import {
  UNDO_TOAST_TTL_MS,
  addDaysLocalISO,
  adoptedRanks,
  buildSuggestionIndex,
  compareTaskOrder,
  planPlacement,
} from '@do-done/shared';
import type {
  CreateProjectInput,
  Placement,
  Project,
  Task,
  TaskFilterInput,
  TaskStatus,
  UpdateProjectInput,
  UpdateTaskInput,
} from '@do-done/shared';
import { getProjectsApi, getTasksApi, getUserId } from './supabase';
import { queryClient } from './query-client';
import { sharedRows } from './shared-query-value';
import { refreshTaskWidgets } from './widgets';
import { scheduleGeofenceSync } from './location-queries';
import { scheduleTaskReminderSync } from './task-reminders';
import { scheduleWatchSync } from './wear';
import { scheduleGardenRefresh } from './garden';
import { notifyAutoSync } from './auto-sync-notice';
import { noteLocalWrite } from './local-write';
import { markArriving, reinsertTask } from './row-arrival';
import { rescheduleInput } from './reschedule';
import {
  fieldsBefore,
  statusRepairs,
  strayedSubtasks,
  undoWaves,
  type FieldChange,
} from './undo-write';
import { createsAsTheyStand, overlayOutbox, replayVerdict, type OutboxScope } from './outbox';
import { outboxStore } from './outbox-store';
import { isOffline } from './connectivity';
import { currentConnectivity } from './connectivity-watch';

type ProjectWithCounts = Project & { task_count: number; open_count: number };

// ─── Query keys ─────────────────────────────────────────────
// Active task lists live under ['tasks','list',…]; completed is kept separate
// so a completion optimistically drops the row from active lists without
// touching the completed cache (the invalidate refills it).
export const taskKeys = {
  all: ['tasks'] as const,
  lists: () => [...taskKeys.all, 'list'] as const,
  today: () => [...taskKeys.lists(), 'today'] as const,
  inbox: () => [...taskKeys.lists(), 'inbox'] as const,
  project: (id: string) => [...taskKeys.lists(), 'project', id] as const,
  // "Everything" lives under lists() so a completion optimistically drops the
  // row from it too (same as today/inbox/project).
  everything: () => [...taskKeys.lists(), 'all'] as const,
  /**
   * The open tasks scheduled or with a deadline on one day, for the Agenda
   * timeline. One cache per day, so a day already seen draws at once when the
   * timeline is swiped back to it. Under lists() for the same reason as the
   * others: the optimistic sweeps patch it.
   */
  day: (day: string) => [...taskKeys.lists(), 'day', day] as const,
  completed: () => [...taskKeys.all, 'completed'] as const,
  search: (q: string) => [...taskKeys.all, 'search', q] as const,
  // A tag list holds finished tasks too (the view's Display menu decides
  // whether to show them), so it can't live under lists() — a completion
  // must not optimistically drop the row out of a list that means to keep it.
  tagged: (tag: string) => [...taskKeys.all, 'tag', tag] as const,
  /**
   * One task on its own — a subtask's parent, for the "↳ parent" breadcrumb.
   *
   * **The only cache under this root that isn't a `Task[]`.** Every optimistic
   * sweep filters on `taskKeys.all`, which matches this by prefix, so they all
   * go through `patchTaskLists` and skip anything that isn't a list. Named here
   * rather than spelled out at the hook so the exception is visible next to the
   * rule it breaks.
   */
  detail: (id: string) => [...taskKeys.all, 'detail', id] as const,
};

export const tagKeys = {
  all: ['tags'] as const,
  summary: () => [...tagKeys.all, 'summary'] as const,
};

/**
 * Shopping lists. Defined here rather than in `list-queries.ts` — which is
 * where every hook that uses it lives — because the optimistic sweeps below
 * have to reach the *items*, and a `list-queries` import here would be a cycle.
 *
 * A list item is a task, so completing one, deleting it or rescheduling it goes
 * through the same writes every other row does. But its cache is under this
 * root rather than `taskKeys`, so a sweep scoped to `taskKeys.all` misses it:
 * ticking something off left the row sitting exactly where it was until the
 * screen was left and re-entered, on the one surface where the tick *is* the
 * feedback.
 *
 * `items()` is swept and the other two are not, and that distinction matters:
 * `index()` caches `Project[]`, which is an array and would sail straight
 * through an `Array.isArray` guard into an updater written for tasks.
 */
export const listKeys = {
  all: ['lists'] as const,
  index: () => [...listKeys.all, 'index'] as const,
  counts: () => [...listKeys.all, 'counts'] as const,
  /** Prefix for every list's items — what the sweeps below match on. */
  items: () => [...listKeys.all, 'items'] as const,
  itemsFor: (listId: string) => [...listKeys.items(), listId] as const,
};

/**
 * Its own root, outside `taskKeys`, for the same reason `tagKeys` is: the
 * optimistic `setQueriesData<Task[]>` sweeps rewrite everything under
 * `taskKeys.all`, and this cache holds a `SuggestionIndex` — a pair of Maps,
 * not an array of tasks.
 *
 * Deliberately **not** in `invalidateTasks()`, which is where it differs from
 * tags. A tag count is an index of what exists and is wrong the moment a task
 * moves; this is a guess from habit, and one more task changes it by about
 * nothing. Refetching 800 rows after every create would be the most expensive
 * write in the app, in service of a suggestion that would have been the same.
 */
export const suggestionKeys = {
  all: ['suggestions'] as const,
  index: () => [...suggestionKeys.all, 'index'] as const,
};

export const projectKeys = {
  all: ['projects'] as const,
  list: () => [...projectKeys.all, 'list'] as const,
  withCounts: () => [...projectKeys.all, 'withCounts'] as const,
};

async function fetchTasks(filters?: TaskFilterInput): Promise<Task[]> {
  const api = await getTasksApi();
  const { data, error } = await api.list(filters);
  if (error) throw error;
  return data ?? [];
}

/**
 * The rows a list query returns, with the offline write queue applied. A
 * refetch that lands before the queue replays would otherwise bring back what
 * the server still holds: a task added offline missing, a task ticked off
 * offline open again. See `overlayOutbox` in `lib/outbox.ts`.
 */
export async function withOutbox(rows: Task[], scope: OutboxScope): Promise<Task[]> {
  await outboxStore.load();
  if (outboxStore.entries().length === 0) return rows;
  return overlayOutbox(rows, scope, outboxStore.entries(), await getUserId());
}

/** Which outbox scope a cached list's key stands for, or null for one it does not draw into. */
function outboxScopeFor(key: readonly unknown[]): OutboxScope | null {
  if (key[0] !== taskKeys.all[0] || key[1] !== 'list') return null;
  switch (key[2]) {
    case 'today':
      return { kind: 'today', datedThrough: todayTaskQuery().datedThrough };
    case 'inbox':
      return { kind: 'inbox' };
    case 'all':
      return { kind: 'everything' };
    case 'day':
      return typeof key[3] === 'string' ? { kind: 'day', day: key[3] } : null;
    case 'project':
      return typeof key[3] === 'string' ? { kind: 'project', projectId: key[3] } : null;
    default:
      return null;
  }
}

/**
 * Put the tasks created offline into the cached lists that would show them.
 *
 * Called when a create is queued, so the new row is in the list under the
 * quick-add sheet as it closes, and once at launch for anything the widget
 * queued. Only rows a list is missing are added, and a row already there is left
 * alone: `toggleComplete` patches its own row, after the completion animation,
 * and patching it here would pull the row out mid-animation.
 */
export async function drawQueuedCreates(): Promise<void> {
  const userId = await getUserId();
  const creates = createsAsTheyStand(outboxStore.entries());
  if (creates.length === 0) return;
  for (const [key, data] of queryClient.getQueriesData<Task[]>({
    queryKey: taskKeys.lists(),
  })) {
    const scope = outboxScopeFor(key);
    if (!scope || !Array.isArray(data)) continue;
    const next = overlayOutbox(data, scope, creates, userId);
    if (next !== data) queryClient.setQueryData(key, next);
  }
}

// ─── Queries ────────────────────────────────────────────────

/**
 * Options a screen passes to the queries it draws its list from.
 *
 * `subscribed: false` while the screen is off view, from `useScreenActive()`.
 * The query keeps its cache and goes inactive, so a write elsewhere marks it
 * stale instead of refetching it, and it refetches when the screen comes back.
 * See `lib/screen-activity.ts`. Omitted, the query is subscribed as before,
 * which is what a caller that is not a screen (the Tasks tab badge) wants.
 */
export interface ScreenQueryOptions {
  subscribed?: boolean;
}

/**
 * The rows Today is built from: every open task scheduled or with a deadline
 * on or before today, every task pinned into Focus, and the other open tasks
 * Focus ranks.
 *
 * This used to be the first 100 tasks by `sort_order`, finished ones included,
 * and Today picked its rows out of that page. Past 100 tasks, a task scheduled
 * today could sort after the cutoff and silently drop out of Today.
 *
 * The dated read runs through tomorrow, not today, so a page fetched just
 * before midnight still holds the new day's tasks until the next refetch.
 * `todayUniverse` filters the extra rows out.
 */
export function todayTaskQuery(now: Date = new Date()): { datedThrough: string } {
  return { datedThrough: addDaysLocalISO(1, now) };
}

export function useTodayTasks(opts: ScreenQueryOptions = {}) {
  return useQuery({
    ...opts,
    queryKey: taskKeys.today(),
    queryFn: async () => {
      const api = await getTasksApi();
      const query = todayTaskQuery();
      const { data, error } = await api.listOpen(query);
      if (error) throw error;
      return withOutbox(data ?? [], { kind: 'today', datedThrough: query.datedThrough });
    },
  });
}

export function useInboxTasks(opts: ScreenQueryOptions = {}) {
  return useQuery({
    ...opts,
    queryKey: taskKeys.inbox(),
    queryFn: async () =>
      withOutbox(await fetchTasks({ status: 'inbox', limit: 50, offset: 0 }), {
        kind: 'inbox',
      }),
  });
}

export function useProjectTasks(projectId: string, opts: ScreenQueryOptions = {}) {
  return useQuery({
    ...opts,
    queryKey: taskKeys.project(projectId),
    queryFn: async () =>
      withOutbox(await fetchTasks({ project_id: projectId, limit: 200, offset: 0 }), {
        kind: 'project',
        projectId,
      }),
  });
}

/** Every task (active + done) — the "All" browse view groups these by status. */
export function useAllTasks(opts: ScreenQueryOptions = {}) {
  return useQuery({
    ...opts,
    queryKey: taskKeys.everything(),
    queryFn: async () =>
      withOutbox(await fetchTasks({ limit: 500, offset: 0 }), { kind: 'everything' }),
  });
}

async function fetchDayTasks(day: string): Promise<Task[]> {
  const api = await getTasksApi();
  const { data, error } = await api.getDatedBetween(day, day);
  if (error) throw error;
  return withOutbox(data ?? [], { kind: 'day', day });
}

/**
 * The open tasks on each of `days`, one query per day.
 *
 * A day-based view must not pick its rows out of `useAllTasks`: that is the
 * first 500 rows in task order, done ones included, so a dated task past the
 * cutoff would be missing from its own day. `getDatedBetween` asks for the day
 * itself. Returns the per-day results in the order of `days`.
 */
export function useDayTasks(days: readonly string[], opts: ScreenQueryOptions = {}) {
  return useQueries({
    queries: days.map((day) => ({
      ...opts,
      queryKey: taskKeys.day(day),
      queryFn: () => fetchDayTasks(day),
    })),
  });
}

/**
 * Warm the cache for days just off screen, so a swipe to them draws at once.
 * A no-op for a day whose cache is still fresh.
 */
export function prefetchDayTasks(days: readonly string[]): void {
  for (const day of days) {
    void queryClient.prefetchQuery({
      queryKey: taskKeys.day(day),
      queryFn: () => fetchDayTasks(day),
    });
  }
}

/** Full-text task search; disabled until the query is non-empty. */
export function useSearchTasks(query: string) {
  const q = query.trim();
  return useQuery({
    queryKey: taskKeys.search(q),
    enabled: q.length > 0,
    // Each refinement is a new key. Without this the list emptied to
    // "Searching…" on every keystroke that survived the debounce, and filled
    // back in a round trip later with mostly the same rows. Keeping the last
    // answer up until the new one lands changes only the rows that differ.
    // Not across a cleared field, which has no results to keep.
    placeholderData: (prev) => (q.length > 0 ? prev : undefined),
    queryFn: async () => {
      const api = await getTasksApi();
      const { data, error } = await api.search(q);
      if (error) throw error;
      return withOutbox(data ?? [], { kind: 'other' });
    },
  });
}

/**
 * Every tag the user has, with its counts.
 *
 * Server-side rather than derived from a loaded list: the tags on the
 * tasks Today happens to hold are not the user's tags, and an index that
 * silently omits some is worse than no index.
 */
export function useTags() {
  return useQuery({
    queryKey: tagKeys.summary(),
    queryFn: async () => {
      const api = await getTasksApi();
      const { data, error } = await api.listTags();
      if (error) throw error;
      return data ?? [];
    },
  });
}

/**
 * The counted history behind quick-add's guesses.
 *
 * One fetch per session, held for it: `staleTime: Infinity` is what makes this
 * a session-long read rather than something `useRefreshOnFocus` re-fires on
 * every tab switch. The index it resolves to is a pair of Maps, built once
 * here rather than per keystroke in the composer.
 *
 * Never call this from `QuickAddFields` — it has to keep working in the widget
 * root, which has no QueryClientProvider. The hosts that *do* have one pass
 * the index down; the widget root builds its own.
 */
export function useSuggestionIndex() {
  return useQuery({
    queryKey: suggestionKeys.index(),
    staleTime: Infinity,
    queryFn: async () => {
      const api = await getTasksApi();
      const { data, error } = await api.suggestionHistory();
      if (error) throw error;
      return buildSuggestionIndex(data ?? []);
    },
  });
}

/** Every task carrying one tag — server-filtered, so nothing is off the page. */
export function useTaggedTasks(tag: string) {
  return useQuery({
    queryKey: taskKeys.tagged(tag),
    enabled: tag.length > 0,
    queryFn: async () => {
      const api = await getTasksApi();
      const { data, error } = await api.listByTag(tag);
      if (error) throw error;
      return withOutbox(data ?? [], { kind: 'other' });
    },
  });
}

export function useCompletedTasks() {
  return useQuery({
    queryKey: taskKeys.completed(),
    queryFn: async () => {
      const api = await getTasksApi();
      const { data, error } = await api.listCompleted({ limit: 200 });
      if (error) throw error;
      return withOutbox(data ?? [], { kind: 'completed' });
    },
  });
}

export function useProject(projectId: string, opts: ScreenQueryOptions = {}) {
  return useQuery({
    ...opts,
    queryKey: [...projectKeys.all, 'detail', projectId] as const,
    queryFn: async () => {
      const api = await getProjectsApi();
      const { data, error } = await api.getById(projectId);
      if (error) throw error;
      return data;
    },
  });
}

/**
 * Resolve a parent task (title, mainly) for a subtask row's "↳ parent"
 * reference. Deduped by parent id, so all subtasks of one parent share a single
 * lookup. Tries the already-cached task lists first — the parent is usually
 * loaded — and only falls back to a fetch when it isn't. Disabled (no query)
 * when the row isn't a subtask.
 */
export function useParentTask(parentId: string | null) {
  return useQuery({
    queryKey: taskKeys.detail(parentId ?? 'none'),
    enabled: !!parentId,
    queryFn: async () => {
      const cached = cachedTaskLists()
        .flat()
        .find((t) => t.id === parentId);
      if (cached) return cached;
      const api = await getTasksApi();
      const { data, error } = await api.getById(parentId as string);
      if (error) throw error;
      return data;
    },
  });
}

/** Plain project list (no counts) — powers the project picker on rows/modal. */
export function useProjects() {
  return useQuery(projectListQuery);
}

const projectListQuery = {
  queryKey: projectKeys.list(),
  queryFn: async (): Promise<Project[]> => {
    const api = await getProjectsApi();
    const { data, error } = await api.list();
    if (error) throw error;
    return data ?? [];
  },
};

const sharedProjects = sharedRows<Project>(queryClient, projectListQuery);

/**
 * One project, for a list row. Every row shares a single subscription to the
 * project list, and re-renders only when its own project changes. A screen that
 * needs the whole list calls `useProjects`.
 */
export function useProjectById(id: string | null | undefined): Project | null {
  return useSyncExternalStore(sharedProjects.subscribe, () => sharedProjects.byId(id));
}

export function useProjectsWithCounts(opts: ScreenQueryOptions = {}) {
  return useQuery({
    ...opts,
    queryKey: projectKeys.withCounts(),
    queryFn: async () => {
      const api = await getProjectsApi();
      const { data, error } = await api.listWithCounts();
      if (error) throw error;
      return (data ?? []) as ProjectWithCounts[];
    },
  });
}

// ─── Mutations (plain functions, not hooks) ─────────────────
//
// These run through the singleton queryClient rather than a component-scoped
// useMutation observer. A task row is removed from its list by its own
// optimistic update, which unmounts it mid-flight — a component-scoped
// observer would then skip onError/onSettled (no rollback, no reconcile).
// Module-level functions outlive the row, so rollback and the reconciling
// invalidate always run.

type TaskListSnapshot = ReturnType<
  typeof queryClient.getQueriesData<Task[]>
>;

/**
 * The rollback token for an optimistic write: every cache `patchTaskLists` is
 * about to touch, as it stood before it touched it.
 *
 * **It has to cover the same roots the patch does.** It read `taskKeys.all`
 * alone while the patch had already grown a second root, so a failed write put
 * the task lists back and left the shopping-list items showing a change that
 * never landed — visible until the next refetch, on the one surface where the
 * row *is* the feedback.
 */
function snapshotTaskLists(): TaskListSnapshot {
  return TASK_LIST_ROOTS.flatMap((key) =>
    queryClient.getQueriesData<Task[]>({ queryKey: key })
  );
}

function restoreTaskLists(prev: TaskListSnapshot) {
  for (const [key, data] of prev) queryClient.setQueryData(key, data);
}

/**
 * Apply an array-shaped updater to every cached task **list** in `scope`,
 * passing over any cache that doesn't hold one.
 *
 * Not everything under `taskKeys.all` is a list. `useParentTask` caches a
 * single `Task` under `taskKeys.detail(id)` for a subtask's "↳ parent"
 * breadcrumb, and a `{ queryKey: taskKeys.all }` filter matches it by prefix —
 * so every one of these sweeps met it with `old.map` / `old.filter` and threw
 * `is not a function`.
 *
 * That throw came out of `setQueriesData` **synchronously**, i.e. before the
 * `try` that owns the write and the reconciling `invalidateTasks()`, and every
 * caller swallows the rejection (`.catch(() => {})`). `setQueriesData` walks
 * the cache in insertion order, so the lists it reached first kept their
 * optimistic patch: the row left the list it was in, nothing was ever sent, and
 * the task stayed exactly where it was. One subtask row anywhere on screen was
 * enough, and the detail cache then outlived it — swipe-to-Tomorrow, delete and
 * every bulk action were dead for the rest of the session.
 *
 * A guard rather than a narrower filter, because the invariant these helpers
 * rely on ("everything here is a `Task[]`") is one a future query can break
 * again just by caching a task on its own. Skipped caches are reconciled by
 * `invalidateTasks()` like everything else.
 */
function patchTaskLists(
  updater: (old: Task[]) => Task[],
  scope?: readonly unknown[]
) {
  for (const key of scope ? [scope] : TASK_LIST_ROOTS) {
    queryClient.setQueriesData<Task[]>({ queryKey: key }, (old) =>
      Array.isArray(old) ? updater(old) : old
    );
  }
}

/**
 * Every root holding a `Task[]`. The shopping-list items are the second one:
 * they are ordinary task rows kept under their own key, so a sweep that only
 * knows about `taskKeys` leaves them showing the state before the write.
 */
const TASK_LIST_ROOTS: readonly (readonly unknown[])[] = [
  taskKeys.all,
  listKeys.items(),
];

/**
 * Stop any refetch that would land on top of the optimistic patch about to be
 * written, across the same roots `patchTaskLists` writes to.
 *
 * A fetch already in the air was sent before this write existed, so its answer
 * is the state the user is trying to change. Letting it resolve afterwards puts
 * the row back where it started — for a whole round trip, until the write's own
 * `invalidateTasks()` fetches again — which reads as the tap having done
 * nothing.
 *
 * `taskKeys.all` was the whole of it while it was the whole of `TASK_LIST_ROOTS`;
 * a shopping list's items are cached under their own root, and `invalidateTasks`
 * refetches that root on *every* write, so on a list the window was wide open.
 */
function cancelTaskFetches(): Promise<void[]> {
  return Promise.all(
    TASK_LIST_ROOTS.map((key) => queryClient.cancelQueries({ queryKey: key }))
  );
}

/** The cached shopping-list item lists. */
function cachedListItems(): Task[][] {
  return queryClient
    .getQueriesData<Task[]>({ queryKey: listKeys.items() })
    .map(([, list]) => list)
    .filter((list): list is Task[] => Array.isArray(list));
}

/** Every cached task list, ignoring the caches that hold something else. */
function cachedTaskLists(): Task[][] {
  return TASK_LIST_ROOTS.flatMap((key) =>
    queryClient
      .getQueriesData<Task[]>({ queryKey: key })
      .map(([, list]) => list)
      .filter((list): list is Task[] => Array.isArray(list))
  );
}

/**
 * The cached copy of each id, taken before a bulk write patches it. Keyed by id
 * (first cache hit wins) so a partial failure can put back exactly the rows that
 * didn't land, instead of reverting the whole cache — including the writes that
 * succeeded.
 */
function snapshotTasksById(ids: Set<string>): Map<string, Task> {
  const byId = new Map<string, Task>();
  for (const list of cachedTaskLists()) {
    for (const t of list) {
      if (ids.has(t.id) && !byId.has(t.id)) byId.set(t.id, t);
    }
  }
  return byId;
}

/** Merge a per-id patch into every cached list. */
function patchCachedTasks(patches: Map<string, UpdateTaskInput>) {
  if (patches.size === 0) return;
  patchTaskLists((old) =>
    old.map((t) => {
      const input = patches.get(t.id);
      return input ? ({ ...t, ...input } as Task) : t;
    })
  );
}

/** The key the cached copy of a task holds. Every copy holds the same one. */
function cachedKey(id: string): number | undefined {
  return cachedTask(id)?.sort_order;
}

/**
 * Give some tasks new keys in every cached list, and re-sort, so the order the
 * finger chose is the order the cache holds for the whole round trip.
 *
 * Without this the cache kept the *pre-drag* order until the write came back,
 * and anything that re-read the cache in between — an optimistic field patch,
 * a background refetch — re-seeded the list into that stale order and then out
 * of it again a moment later. Every list is in the user's task order
 * (`compareTaskOrder`, which `TasksApi` reads by and `generateFocusList`
 * shows), so re-sorting here reproduces what the refetch will return.
 */
function patchCachedOrder(ranks: Map<string, number>) {
  if (ranks.size === 0) return;
  patchTaskLists((old) =>
    old
      .map((t) => {
        const rank = ranks.get(t.id);
        return rank === undefined ? t : ({ ...t, sort_order: rank } as Task);
      })
      .sort(compareTaskOrder)
  );
}

/**
 * What a drop writes for the order.
 *
 * - `place`: one task moves next to its new neighbours in `orderedIds`, the
 *   section it was dropped into. Every other task keeps its key, which is what
 *   keeps any two tasks in the same relative order in every view.
 * - `adopt`: a sorted view is being made manual, so the order it showed
 *   becomes the order of the tasks in it. They swap keys among themselves and
 *   tasks the view does not show keep their places.
 */
type OrderWrite =
  | { kind: 'place'; taskId: string; orderedIds: string[] }
  | { kind: 'adopt'; orderedIds: string[] };

/** The keys to show until the server answers, and the neighbours to send. */
function provisionalOrder(write: OrderWrite): {
  ranks: Map<string, number>;
  placement: Placement | null;
} {
  if (write.kind === 'adopt') {
    return { ranks: adoptedRanks(write.orderedIds, cachedKey), placement: null };
  }
  const placement = planPlacement(write.orderedIds, write.taskId, cachedKey);
  return {
    ranks: placement ? new Map([[write.taskId, placement.rank]]) : new Map(),
    placement,
  };
}

/**
 * Send an order write. The server works out the keys from what it holds (see
 * `TasksApi.place`), so the provisional ones above only have to be right for
 * the list on screen.
 */
async function sendOrder(
  api: Awaited<ReturnType<typeof getTasksApi>>,
  write: OrderWrite,
  placement: Placement | null
): Promise<Error | null> {
  if (write.kind === 'adopt') return (await api.adoptOrder(write.orderedIds)).error;
  // Alone in its section, or not in it at all: nothing to sit next to.
  if (!placement || (placement.after === null && placement.before === null)) {
    return null;
  }
  const { error } = await api.place(write.taskId, {
    after: placement.after,
    before: placement.before,
  });
  return error;
}

/**
 * Write a row the editor has just saved into every cached copy of it, without
 * refetching anything.
 *
 * The editor autosaves 250ms after each pause in typing. Each save used to call
 * `invalidateTasks()`, which refetched every task list under the open sheet on
 * the JS thread the title field needs. Patching keeps the rows behind the sheet
 * current; the editor runs the full `invalidateTasks()` once, when it closes
 * (`createEditorReconciler` in `editor-reconcile.ts`).
 *
 * Rows only change in place. A row the save moved out of a list (re-dated off
 * Today, ticked done) stays where it is until that close-time refetch, which is
 * when the sheet is no longer covering it. The subtask breadcrumb's single-task
 * cache (`taskKeys.detail`) is patched too, so a renamed parent reads right.
 */
export function patchSavedTask(row: Task) {
  // The side effects of a write still run per save. A reminder armed against
  // this task, the widgets and the watch must not wait for the sheet to close:
  // set 3pm at 2:40, press Home without closing, and the reminder has to exist.
  notifyTaskWritten();
  // Only the caches that hold the row are written. `setQueriesData` marks every
  // query it visits as updated, even when the updater hands back the same
  // array, which would notify every list and wake the persister on each save.
  for (const root of TASK_LIST_ROOTS) {
    for (const [key, list] of queryClient.getQueriesData<Task[]>({
      queryKey: root,
    })) {
      if (!Array.isArray(list) || !list.some((t) => t.id === row.id)) continue;
      queryClient.setQueryData<Task[]>(
        key,
        list.map((t) => (t.id === row.id ? ({ ...t, ...row } as Task) : t))
      );
    }
  }
  queryClient.setQueryData<Task | null>(taskKeys.detail(row.id), (old) =>
    old ? ({ ...old, ...row } as Task) : old
  );
}

/**
 * Cached rows whose parent is `parentId`, in list order, one copy per id.
 *
 * The editor seeds its subtask list from this so the rows are on screen in the
 * first frame instead of arriving with the fetch. It can be incomplete — a list
 * holds only what its view shows — so the fetch still runs and corrects it.
 */
export function cachedSubtasks(parentId: string): Task[] {
  const byId = new Map<string, Task>();
  for (const list of cachedTaskLists()) {
    for (const t of list) {
      if (t.parent_task_id === parentId && !byId.has(t.id)) byId.set(t.id, t);
    }
  }
  return [...byId.values()].sort(compareTaskOrder);
}

/** The cached copy of one task, from whichever list holds it. */
export function cachedTask(id: string): Task | null {
  for (const list of cachedTaskLists()) {
    const hit = list.find((t) => t.id === id);
    if (hit) return hit;
  }
  return null;
}

/** Put the pre-write copy back for `ids` only; every other row keeps its patch. */
function restoreCachedTasks(prevById: Map<string, Task>, ids: Set<string>) {
  if (ids.size === 0) return;
  patchTaskLists((old) =>
    old.map((t) => (ids.has(t.id) ? prevById.get(t.id) ?? t : t))
  );
}

/**
 * What every task write has to tell the world outside the query cache. Each is
 * debounced. `invalidateTasks` calls this; so does `patchSavedTask`, which
 * updates the cache without refetching but still has to reach these.
 */
function notifyTaskWritten() {
  // Keep home-screen widgets in sync with in-app changes (debounced, Android-only).
  refreshTaskWidgets();
  // Completing the last task at a place should retire its geofence, and
  // reopening one should bring it back. Debounced — this runs on every write.
  scheduleGeofenceSync();
  // A per-task reminder is armed against a specific task at a specific
  // instant, so the moment it most needs to exist is the moment the task is
  // created or re-dated. Foreground-only re-arming would miss exactly that.
  // Debounced for the same reason as the two above.
  scheduleTaskReminderSync();
  // A paired watch reads a snapshot rather than the database, so a task ticked
  // off on the phone stays on the wrist until the phone says otherwise. Same
  // debounce, same fire-and-forget.
  scheduleWatchSync();
  // Finishing a task can make today a day worked. The database records it in
  // the same write, so a re-read a moment later sees it.
  scheduleGardenRefresh();
}

export function invalidateTasks() {
  // The refetches below confirm what the optimistic patch already drew, so the
  // updating bar stays down for them. See lib/local-write.ts.
  noteLocalWrite();
  queryClient.invalidateQueries({ queryKey: taskKeys.all });
  queryClient.invalidateQueries({ queryKey: projectKeys.all });
  // The tag summary is counts over tasks, so any write can move it — a tag
  // added in the editor, a task completed, a task deleted. Kept out of
  // taskKeys so the optimistic `setQueriesData<Task[]>` sweeps never reach
  // it: its cached value is TagSummary[], not Task[].
  queryClient.invalidateQueries({ queryKey: tagKeys.all });
  // Same argument as tags, one root over: a list's items and its open/bought
  // counts are a view of task rows, so any write can move them.
  queryClient.invalidateQueries({ queryKey: listKeys.all });
  notifyTaskWritten();
}

/**
 * The lists a task was dropped from, as they stood before, so undoing the
 * drop can put the row back in the cache instead of waiting for the server.
 *
 * Without this an undone completion or deletion came back only with the
 * refetch: a round trip after the tap, at full height, pushing the list down
 * in one frame. The row it was undone from had already unmounted, so it could
 * not animate anything. Putting it back optimistically lets it mount on the
 * same frame as the tap and open up in place (see `lib/row-arrival.ts`).
 *
 * Held for twice the undo window and then forgotten, so a task completed and
 * never undone does not keep its lists alive for the session.
 */
const droppedFrom = new Map<string, TaskListSnapshot>();

function rememberDrop(id: string, prev: TaskListSnapshot) {
  const lists = prev.filter(
    ([, data]) => Array.isArray(data) && data.some((t) => t.id === id)
  );
  if (lists.length === 0) return;
  droppedFrom.set(id, lists);
  setTimeout(() => {
    if (droppedFrom.get(id) === lists) droppedFrom.delete(id);
  }, UNDO_TOAST_TTL_MS * 2);
}

/**
 * Put dropped rows back where they were, and say they are arriving. Returns
 * whether anything went back. A no-op for a list a refetch has already
 * restored, or for a drop that never happened (an Undo tapped during the
 * hold, while the row was still on screen).
 */
function restoreDrops(ids: Iterable<string>): boolean {
  const arrived: string[] = [];
  for (const id of ids) {
    const lists = droppedFrom.get(id);
    if (!lists) continue;
    droppedFrom.delete(id);
    if (reinsertInto(lists, id)) arrived.push(id);
  }
  markArriving(arrived);
  return arrived.length > 0;
}

/** Put one row back into each of `lists` it was in. True if any took it. */
function reinsertInto(lists: TaskListSnapshot, id: string): boolean {
  let any = false;
  for (const [key, before] of lists) {
    if (!Array.isArray(before)) continue;
    queryClient.setQueryData<Task[]>(key, (current) => {
      if (!Array.isArray(current)) return current;
      const next = reinsertTask(current, before, id);
      if (!next) return current;
      any = true;
      return next;
    });
  }
  return any;
}

export interface ToggleCompleteOptions {
  /**
   * Keep the task in its list for this long before dropping it, so the row can
   * play its completion animation while it is still mounted.
   *
   * Only the *disappearance* is held. The write goes out immediately either
   * way, so nothing is lost if the app is backgrounded or killed mid-animation
   * — the hold is a rendering concern that never reaches the network.
   */
  holdMs?: number;
  /**
   * Reopening only: the status the task held before it was completed, so an
   * Undo restores the state the user actually had. Omitted for a plain
   * uncheck, which has no earlier state to go back to and lands on
   * `not_started`. Ignored when completing.
   */
  restoreStatus?: TaskStatus;
  /**
   * Completing only: the list on screen keeps done tasks ("Show completed"
   * is on), so mark the row done in place rather than filtering it out.
   *
   * Filtering it took the row out of `everything` and `project` too, which do
   * hold done tasks. The check never showed, and the row came back under Done a
   * round trip later. Each view's own filter hides done rows unless Show
   * completed is on, so patching in place is safe for every view that reads
   * these caches. The inbox cache is the exception and is still filtered: its
   * query is `status = inbox`, so the server would drop the row anyway, and the
   * tab badge counts that cache directly.
   */
  keepInLists?: boolean;
}

/**
 * The fields a completion or a reopen changes, as the write will produce them.
 * The same guard `TasksApi.reopen` applies, so the row the user sees is the row
 * the write is about to produce.
 */
export function completionPatch(
  complete: boolean,
  restoreStatus?: TaskStatus,
  now: Date = new Date()
): Pick<Task, 'status' | 'completed_at'> {
  return {
    status: complete
      ? 'done'
      : restoreStatus && restoreStatus !== 'done'
        ? restoreStatus
        : 'not_started',
    completed_at: complete ? now.toISOString() : null,
  };
}

/**
 * The caches a completion patches in place whatever the screen, because they
 * keep done rows: a tag list and search results. Without this a reopened row
 * there kept its done styling until the refetch.
 */
const KEEPS_DONE_ROOTS: readonly (readonly unknown[])[] = [
  [...taskKeys.all, 'tag'],
  [...taskKeys.all, 'search'],
];

/**
 * Completion writes in flight, one chain per task id, and the sequence number
 * of the most recent *intent* for that id.
 *
 * Undo is a second write to the same row while the first is still in the air:
 * the toast goes up the moment the completion is sent, and the row is still
 * being held on screen for its collapse animation. Fired concurrently, the two
 * UPDATEs race — the row keeps whichever reached Postgres second — so tapping
 * Undo quickly could leave the task completed and the toast looking inert.
 *
 * Chaining per id makes the *last intent* the last write. The sequence number
 * is claimed before the queue is joined, so a superseded write also knows to
 * keep its hands off the cache on the way out: its `dropFromLists()` would
 * otherwise fire mid-undo and take the row the user just asked back.
 */
const completionChains = new Map<string, Promise<unknown>>();
const completionSeq = new Map<string, number>();

/** Complete or reopen a task, optimistically removing it from the relevant cache. */
export async function toggleComplete(
  id: string,
  complete: boolean,
  options: ToggleCompleteOptions = {}
) {
  const seq = (completionSeq.get(id) ?? 0) + 1;
  completionSeq.set(id, seq);

  const run = () => runToggleComplete(id, complete, options, seq);
  // `.then(run, run)` rather than `.finally` — a failed write must not stop the
  // next one from being attempted, and must not reject *its* promise either.
  const chained = (completionChains.get(id) ?? Promise.resolve()).then(run, run);
  completionChains.set(
    id,
    chained.catch(() => {})
  );

  try {
    return await chained;
  } finally {
    // Last one out clears the row's slot, so the map can't grow with the
    // session. A newer intent means the chain is still someone else's.
    if (completionSeq.get(id) === seq) {
      completionSeq.delete(id);
      completionChains.delete(id);
    }
  }
}

async function runToggleComplete(
  id: string,
  complete: boolean,
  options: ToggleCompleteOptions,
  seq: number
) {
  /** True once a newer toggle for this row has been asked for (an Undo tap). */
  const superseded = () => (completionSeq.get(id) ?? seq) !== seq;

  const holdMs = options.holdMs ?? 0;
  await cancelTaskFetches();
  const prev = snapshotTaskLists();

  const patch = completionPatch(complete, options.restoreStatus);
  const inPlace = (old: Task[]) =>
    old.map((t) => (t.id === id ? { ...t, ...patch } : t));
  const without = (old: Task[]) => old.filter((t) => t.id !== id);

  // An Undo: the row it came from is gone, so the cache has to bring it back.
  // After the snapshot, so a failed reopen takes the reinserted row out again.
  if (!complete) restoreDrops([id]);

  const dropFromLists = () => {
    if (complete) {
      rememberDrop(id, prev);
      if (options.keepInLists) {
        // The list on screen keeps done rows, so the row stays and turns done.
        patchTaskLists(inPlace, taskKeys.lists());
        patchTaskLists(without, taskKeys.inbox());
      } else {
        // Drop from active lists (today / inbox / project / all).
        patchTaskLists(without, taskKeys.lists());
      }
    } else {
      // Reopening removes the row from the completed list, and turns it open
      // again in any active list that still held it as done.
      patchTaskLists(without, taskKeys.completed());
      patchTaskLists(inPlace, taskKeys.lists());
      // The reopen also withdraws the next occurrence its completion created,
      // if the task repeats (`TasksApi.reopen`). Take that row out now rather
      // than a round trip later.
      patchTaskLists((old) =>
        old.filter(
          (t) =>
            !(t.repeated_from === id && t.status !== 'done' && t.status !== 'cancelled')
        )
      );
    }
    for (const root of KEEPS_DONE_ROOTS) patchTaskLists(inPlace, root);
    // A shopping list keeps its items either way: ticking one moves it into
    // the "Got it" section rather than out of the list. So this root is
    // patched in place rather than filtered — without it the row's only way
    // to reach the cart was the refetch, which arrives a round trip after the
    // animation has finished and reads as the item vanishing and coming back.
    //
    // A shopping list keys a row by which side of the cart it is on, so the
    // moved item mounts fresh in its new section. Marked so it opens up there
    // rather than appearing at full height.
    if (
      cachedListItems().some((list) => list.some((t) => t.id === id))
    ) {
      markArriving([id]);
    }
    patchTaskLists(inPlace, listKeys.items());
  };

  // Without a hold this is the usual optimistic patch: the row goes on the same
  // frame as the tap. With one, the row stays put and the caller's animation
  // owns the exit.
  if (holdMs === 0) dropFromLists();

  const startedAt = Date.now();
  // With no network the write is queued instead of sent, and so is one that
  // got no answer (a timeout, a dropped connection). Either way the row moves
  // as if it had worked, and `outbox-sync.ts` sends it later. A completion is
  // safe to send twice: a task that is already done stays done.
  //
  // It also queues behind any write to this task still waiting. Sent directly,
  // an Undo would land first and the older queued tick would then complete the
  // task again, and a tick on a task created offline would find no row.
  //
  // A repeating task's completion creates its next occurrence as a new row.
  // The caller's toast says when it comes back. A queued one has no `next` to
  // report: the occurrence is created when the completion is sent.
  let next: Task | null | undefined;
  let failure: { error: unknown } | null = null;
  let queue = isOffline(currentConnectivity()) || (await outboxStore.hasWritesTo(id));
  if (!queue) {
    try {
      const api = await getTasksApi();
      if (complete) {
        const res = await api.complete(id);
        if (res.error) failure = { error: res.error };
        next = res.next;
      } else {
        const { error } = await api.reopen(id, options.restoreStatus);
        if (error) failure = { error };
      }
      queue = !!failure && replayVerdict('complete', failure.error) === 'retry';
    } catch (e) {
      failure = { error: e };
      queue = true;
    }
  }
  if (queue) {
    const userId = await getUserId().catch(() => undefined);
    if (userId) {
      await outboxStore.add(
        userId,
        { kind: 'complete', taskId: id, complete, restoreStatus: options.restoreStatus },
        new Date(startedAt)
      );
      failure = null;
    } else {
      failure ??= { error: new Error('Not signed in') };
    }
  }
  if (failure) {
    // A no-op when we never dropped anything, which is exactly right — the
    // caller un-collapses the row and it was never missing from the list.
    restoreTaskLists(prev);
    if (!superseded()) invalidateTasks();
    throw failure.error;
  }

  if (holdMs > 0) {
    // Measured from the tap, not from here: a slow write has already spent part
    // of the animation's runtime, and waiting the full hold on top of it would
    // leave a finished row sitting there.
    const remaining = holdMs - (Date.now() - startedAt);
    // Nothing to hold *for* once an Undo is queued behind us: the row is
    // staying, and the sooner the reopen goes out the better.
    if (remaining > 0 && !superseded())
      await new Promise((r) => setTimeout(r, remaining));
    if (!superseded()) dropFromLists();
  }
  // Held until now on purpose: a refetch landing mid-animation would report the
  // task as done and pull the row out from under it. Skipped when superseded —
  // the write queued behind us invalidates on its own, and this one's refetch
  // would only race it with an answer the user has already taken back.
  //
  // The next occurrence of a repeating task arrives with this refetch. Marked
  // so its row opens up wherever it lands rather than appearing at full
  // height.
  if (next) markArriving([next.id]);
  if (!superseded()) invalidateTasks();
  return { next };
}

export interface UpdateTaskOptions {
  /**
   * Leave the cache alone for this long so the caller's exit animation can play
   * over the row. Same contract as {@link DeleteTaskOptions.holdMs}.
   *
   * A patch that moves a task out of the list on screen (a reschedule off
   * Today) used to land on the tap, so the row vanished in one frame and the
   * rows below jumped up. Zero, the default, is that behaviour, and is right
   * for any write that leaves the row where it is.
   */
  holdMs?: number;
  /**
   * The caller shows its own toast, and puts the returned `notice` in it. One
   * toast shows at a time, so a separate one for the auto-sync would replace
   * the caller's and take its Undo away.
   */
  callerShowsNotice?: boolean;
}

export interface UpdateTaskResult {
  /** What the status ↔ schedule setting also changed, in words. */
  notice: string | null;
  /** Put the edited fields back. Null when the task was in no cached list. */
  undo: (() => Promise<void>) | null;
}

/** Patch a task in place across every cached list (reschedule, field edits). */
export async function updateTask(
  id: string,
  input: UpdateTaskInput,
  options: UpdateTaskOptions = {}
): Promise<UpdateTaskResult> {
  const holdMs = options.holdMs ?? 0;
  await cancelTaskFetches();
  const prev = snapshotTaskLists();
  const before = snapshotTasksById(new Set([id])).get(id);
  let notice: string | null = null;
  const applyPatch = () =>
    patchTaskLists((old) =>
      old.map((t) => (t.id === id ? ({ ...t, ...input } as Task) : t))
    );

  if (holdMs === 0) applyPatch();

  const startedAt = Date.now();
  try {
    const api = await getTasksApi();
    const { error, autoSync } = await api.update(id, input);
    if (error) throw error;
    // The status ↔ schedule rule may have changed something the caller didn't
    // ask for — re-dating a task into the horizon moves it to Next. Said here,
    // at the one door every mobile write goes through, rather than at each of
    // the swipe / drag / editor / bulk call sites that would each have to
    // remember to.
    notice = autoSync?.notice ?? null;
    if (!options.callerShowsNotice) notifyAutoSync(notice);
  } catch (e) {
    // A no-op when the patch was held, which is right: the caller un-collapses
    // the row and it was never missing from the list.
    restoreTaskLists(prev);
    invalidateTasks();
    throw e;
  }

  if (holdMs > 0) {
    // Measured from the tap, as `deleteTask` does: a slow write has already
    // spent part of the animation.
    const remaining = holdMs - (Date.now() - startedAt);
    if (remaining > 0) await new Promise((r) => setTimeout(r, remaining));
    applyPatch();
  }
  // Held until now on purpose: a refetch landing mid-animation would move the
  // row out from under its own exit.
  invalidateTasks();
  return {
    notice,
    undo: before
      ? () => undoFieldChanges([{ before, written: input }], prev)
      : null,
  };
}

/**
 * Take field edits back: the Undo on a reschedule and on a bulk edit.
 *
 * The rows go back into `listsBefore`, the lists they were in, with their old
 * values, on the tap. The refetch after the edit has usually dropped them from
 * the ones they no longer belong to. Throws if any did not land, so the toast
 * can say so.
 */
async function undoFieldChanges(
  changes: FieldChange[],
  listsBefore: TaskListSnapshot
): Promise<void> {
  await cancelTaskFetches();
  const prev = snapshotTaskLists();
  markArriving(
    changes.map((c) => c.before.id).filter((id) => reinsertInto(listsBefore, id))
  );
  patchCachedTasks(
    new Map(
      changes.map((c) => [
        c.before.id,
        { ...fieldsBefore(c), status: c.before.status },
      ])
    )
  );
  try {
    const api = await getTasksApi();
    for (const wave of undoWaves(changes)) {
      const sent = await api.bulkUpdate(
        wave.map((c) => ({ id: c.before.id, input: fieldsBefore(c) }))
      );
      if (sent.error) throw sent.error;
      const repairs = statusRepairs(wave, sent.data);
      if (repairs.length === 0) continue;
      const repaired = await api.bulkUpdate(repairs);
      if (repaired.error) throw repaired.error;
    }
  } catch (e) {
    restoreTaskLists(prev);
    throw e;
  } finally {
    invalidateTasks();
  }
}

export interface DeleteTaskOptions {
  /**
   * Keep the row in the cache for this long so the caller's exit animation can
   * play over it.
   *
   * Without it the optimistic patch drops the row on the same tick as the tap,
   * which is why a deletion had no gesture at all: the row was there, and then
   * it was not. Zero (the default) is the old behaviour, and is what a
   * caller with nothing on screen to animate should pass.
   */
  holdMs?: number;
}

/**
 * Delete a task, optimistically removing it from every cached list.
 *
 * Nothing is destroyed — `TasksApi.delete` stamps the rows and hides them —
 * so the returned ids are an undo token: hand them to {@link restoreTasks} and
 * the same tasks come back, subtasks and attachments included. See the
 * deletion notes in `packages/api-client/src/tasks.ts`.
 */
export async function deleteTask(
  id: string,
  options: DeleteTaskOptions = {}
): Promise<string[]> {
  const holdMs = options.holdMs ?? 0;
  await cancelTaskFetches();
  const prev = snapshotTaskLists();
  const dropFromLists = () => {
    rememberDrop(id, prev);
    patchTaskLists((old) => old.filter((t) => t.id !== id));
  };

  if (holdMs === 0) dropFromLists();

  const startedAt = Date.now();
  let ids: string[];
  try {
    const api = await getTasksApi();
    const result = await api.delete(id);
    if (result.error) throw result.error;
    ids = result.ids;
  } catch (e) {
    // A no-op when we never dropped anything, which is exactly right — the
    // caller un-collapses the row and it was never missing from the list.
    restoreTaskLists(prev);
    invalidateTasks();
    throw e;
  }

  if (holdMs > 0) {
    // Measured from the tap, not from here: a slow write has already spent part
    // of the animation's runtime, and waiting the full envelope on top of it
    // would leave a finished row sitting there at zero height.
    const remaining = holdMs - (Date.now() - startedAt);
    if (remaining > 0) await new Promise((r) => setTimeout(r, remaining));
    dropFromLists();
  }
  // Held until now on purpose: a refetch landing mid-animation would report the
  // task as still present and pull the row back out from under its own exit.
  invalidateTasks();
  return ids;
}

/**
 * Undo a delete: the same rows, back where they were.
 *
 * The task the delete was started from is put back in the cache straight
 * away, from the lists `deleteTask` remembered, so its row opens up in place
 * on the tap. Everything else the delete took (its subtasks, its files) comes
 * back with the invalidate, because only the server still holds it, which is
 * the point of the soft delete.
 */
export async function restoreTasks(ids: string[]) {
  if (ids.length === 0) return;
  await cancelTaskFetches();
  const prev = snapshotTaskLists();
  restoreDrops(ids);
  try {
    const api = await getTasksApi();
    const { error } = await api.restore(ids);
    if (error) throw error;
  } catch (e) {
    restoreTaskLists(prev);
    throw e;
  } finally {
    invalidateTasks();
  }
}

/**
 * Destroy anything whose retention window has run out.
 *
 * Fire-and-forget housekeeping: nothing on screen depends on it, since these
 * rows have been invisible since the moment they were deleted. Driven from the
 * app's sweeps rather than a server timer — the same shape, and the same
 * reasoning, as `syncScheduledToStatus`.
 */
export async function purgeDeletedTasks() {
  try {
    const api = await getTasksApi();
    await api.purgeDeleted();
  } catch {
    // The next launch tries again.
  }
}

/** How a bulk write went, so the caller can tell the user when part of it didn't. */
export interface BulkWriteResult {
  /** Rows the server accepted. */
  updated: number;
  /** Rows that didn't land and were rolled back locally. */
  failed: number;
  /** The rows that landed, as they stood before, for the toast to name. */
  landed: Task[];
  /** Take back the rows that landed. Null when none did. */
  undo: (() => Promise<void>) | null;
}

const NOTHING_WRITTEN: BulkWriteResult = {
  updated: 0,
  failed: 0,
  landed: [],
  undo: null,
};

/**
 * Apply per-task patches in one go (bulk reschedule / move / priority).
 * Optimistically patches every target row across the cache, then writes via
 * TasksApi.bulkUpdate (which fans out to update, so pet feeding still fires).
 *
 * A bulk write is not all-or-nothing: rows that landed keep their new values and
 * only the failures are rolled back. Reverting the whole batch because one row
 * failed is what made a bulk reschedule look like it silently undid itself.
 */
async function bulkPatchTasks(
  patches: Array<{ id: string; input: UpdateTaskInput }>
): Promise<BulkWriteResult> {
  if (patches.length === 0) return NOTHING_WRITTEN;
  await cancelTaskFetches();
  const byId = new Map(patches.map((p) => [p.id, p.input]));
  const prev = snapshotTaskLists();
  const prevById = snapshotTasksById(new Set(byId.keys()));
  patchCachedTasks(byId);

  let failedIds: string[];
  let descendants: Task[] = [];
  try {
    const api = await getTasksApi();
    // Read before the move, for its undo (`strayedSubtasks`). A failed read
    // comes back empty and does not stop the move.
    if (patches.some((p) => 'project_id' in p.input)) {
      descendants = (await api.listDescendants([...byId.keys()])).data;
    }
    ({ failedIds } = await api.bulkUpdate(patches));
  } catch {
    // bulkUpdate contains per-row failures itself, so reaching here means the
    // batch never ran (no session, no client) — nothing landed.
    failedIds = [...byId.keys()];
  }

  const failed = new Set(failedIds);
  // Re-assert the patch for everything that landed. A background refetch kicked
  // off mid-write (screen focus, app resume) can resolve *after* the optimistic
  // patch and overwrite it with pre-write rows — the longer the batch, the wider
  // that window, which is why it bit bulk actions and not single-row edits.
  patchCachedTasks(new Map([...byId].filter(([id]) => !failed.has(id))));
  restoreCachedTasks(prevById, failed);
  const changes: FieldChange[] = [];
  for (const [id, written] of byId) {
    const before = prevById.get(id);
    if (before && !failed.has(id)) changes.push({ before, written });
  }
  invalidateTasks();
  return {
    updated: patches.length - failed.size,
    failed: failed.size,
    landed: changes.map((c) => c.before),
    undo:
      changes.length > 0
        ? () =>
            undoFieldChanges(
              [...changes, ...strayedSubtasks(changes, descendants)],
              prev
            )
        : null,
  };
}

/** Apply one patch to many tasks at once. */
export async function bulkUpdateTasks(
  ids: string[],
  input: UpdateTaskInput
): Promise<BulkWriteResult> {
  return bulkPatchTasks(ids.map((id) => ({ id, input })));
}

/**
 * Bulk reschedule: set the do-date, dragging a now-stale hard deadline along
 * with it exactly as the single-row swipe reschedule does (`rescheduleInput`).
 */
export async function bulkRescheduleTasks(
  ids: string[],
  date: string
): Promise<BulkWriteResult> {
  const byId = snapshotTasksById(new Set(ids));
  return bulkPatchTasks(
    ids.map((id) => ({ id, input: rescheduleInput(byId.get(id), date) }))
  );
}

/**
 * Complete or delete many tasks at once, optimistically dropping them from the
 * cache. Unlike a patch these remove rows, so a partial failure can't be undone
 * row-by-row in place — the full snapshot goes back only when nothing landed,
 * and otherwise the reconciling invalidate brings the stragglers back.
 */
async function bulkRemoveTasks(
  ids: string[],
  scope: readonly unknown[],
  write: (api: Awaited<ReturnType<typeof getTasksApi>>) => Promise<string[]>,
  undo: (landed: Task[]) => Promise<void>
): Promise<BulkWriteResult> {
  if (ids.length === 0) return NOTHING_WRITTEN;
  await cancelTaskFetches();
  const prev = snapshotTaskLists();
  const idSet = new Set(ids);
  const prevById = snapshotTasksById(idSet);
  patchTaskLists((old) => old.filter((t) => !idSet.has(t.id)), scope);

  let failedIds: string[];
  try {
    failedIds = await write(await getTasksApi());
  } catch {
    failedIds = ids;
  }
  if (failedIds.length === ids.length) restoreTaskLists(prev);
  const failed = new Set(failedIds);
  const landed = ids.flatMap((id) => {
    const before = prevById.get(id);
    return before && !failed.has(id) ? [before] : [];
  });
  for (const t of landed) rememberDrop(t.id, prev);
  invalidateTasks();
  return {
    updated: ids.length - failedIds.length,
    failed: failedIds.length,
    landed,
    undo: landed.length > 0 ? () => undo(landed) : null,
  };
}

/** Complete many tasks at once, optimistically dropping them from active lists. */
export async function bulkCompleteTasks(ids: string[]): Promise<BulkWriteResult> {
  // status→done routes through update(), which stamps completed_at.
  return bulkRemoveTasks(
    ids,
    taskKeys.lists(),
    async (api) => {
      const { failedIds } = await api.bulkUpdate(
        ids.map((id) => ({ id, input: { status: 'done' as const } }))
      );
      return failedIds;
    },
    // A task that was already done was not changed, so it stays done.
    (landed) => reopenTasks(landed.filter((t) => t.status !== 'done'))
  );
}

/**
 * Undo a bulk completion: each task goes back to the status it had. Reopening
 * also withdraws the next occurrence a repeating task's completion created.
 */
async function reopenTasks(tasks: Task[]): Promise<void> {
  await cancelTaskFetches();
  const prev = snapshotTaskLists();
  const byId = new Map(tasks.map((t) => [t.id, t]));
  restoreDrops(byId.keys());
  patchTaskLists((old) =>
    old
      .filter((t) => !(t.repeated_from && byId.has(t.repeated_from) && t.status !== 'done'))
      .map((t) => {
        const before = byId.get(t.id);
        return before ? { ...t, ...completionPatch(false, before.status) } : t;
      })
  );
  try {
    const api = await getTasksApi();
    const results = await Promise.all(tasks.map((t) => api.reopen(t.id, t.status)));
    const error = results.find((r) => r.error)?.error;
    if (error) throw error;
  } catch (e) {
    restoreTaskLists(prev);
    throw e;
  } finally {
    invalidateTasks();
  }
}

/** Delete many tasks at once, optimistically removing them from every list. */
export async function bulkDeleteTasks(ids: string[]): Promise<BulkWriteResult> {
  // Every row the deletes took, subtasks included. This is the undo token.
  const taken = new Set<string>();
  return bulkRemoveTasks(
    ids,
    taskKeys.all,
    async (api) => {
      const results = await Promise.all(
        ids.map(async (id) => {
          try {
            const { error, ids: deleted } = await api.delete(id);
            if (!error) for (const d of deleted) taken.add(d);
            return { id, error };
          } catch (e) {
            return { id, error: e as Error };
          }
        })
      );
      return results.filter((r) => r.error).map((r) => r.id);
    },
    () => restoreTasks([...taken])
  );
}

/** Create a project, then refetch project lists. Returns the new project. */
export async function createProject(
  input: CreateProjectInput
): Promise<Project> {
  const api = await getProjectsApi();
  const { data, error } = await api.create(input);
  if (error) throw error;
  queryClient.invalidateQueries({ queryKey: projectKeys.all });
  return data as Project;
}

/**
 * Rename a project or list, or change its colour or icon.
 *
 * `projectKeys.all` covers the detail read the list screen's title bar uses,
 * so the header changes with the write rather than on the next focus.
 */
export async function updateProject(
  id: string,
  input: UpdateProjectInput
): Promise<Project> {
  const api = await getProjectsApi();
  const { data, error } = await api.update(id, input);
  if (error) throw error;
  queryClient.invalidateQueries({ queryKey: projectKeys.all });
  return data as Project;
}

/**
 * Delete a project or list. The tasks in it survive, unfiled — that is what
 * the column's `on delete set null` does, and what the confirmation says.
 *
 * `invalidateTasks()` as well as the project caches, because every row that
 * pointed at it is now drawing a project that is gone.
 */
export async function deleteProject(id: string): Promise<void> {
  const api = await getProjectsApi();
  const { error } = await api.delete(id);
  if (error) throw error;
  queryClient.invalidateQueries({ queryKey: projectKeys.all });
  invalidateTasks();
}

/**
 * The quick-add surfaces' inline "New project" action. Same write as
 * {@link createProject}, but it reports failure by returning null instead of
 * throwing: the caller is a popover floating over a half-typed task, and an
 * unhandled rejection there would take the capture down with it.
 */
export async function createProjectOrNull(
  name: string,
  color: string
): Promise<Project | null> {
  try {
    return await createProject({ name, color });
  } catch (err) {
    console.error("Create project failed:", err);
    return null;
  }
}

/**
 * Persist a reordered set of project ids (drag-to-reorder). The caller owns the
 * optimistic local order; here we just write sort_order and reconcile. The new
 * order flows to every project list (this tab, the picker, the web sidebar).
 */
export async function reorderProjects(orderedIds: string[]) {
  const api = await getProjectsApi();
  const { error } = await api.reorder(orderedIds);
  queryClient.invalidateQueries({ queryKey: projectKeys.all });
  if (error) throw error;
}

/**
 * Persist a drop within one section: `taskId` moves next to its new
 * neighbours in `orderedIds`, the section's order after the drop.
 *
 * The dropped order goes into the cache *before* the write, not after it. The
 * drag list keeps a local copy too, but it re-seeds itself from the cache
 * whenever the cache changes — so a cache still holding the pre-drag order is
 * one background refetch away from yanking the row back out from under the
 * finger.
 */
export async function reorderTasks(taskId: string, orderedIds: string[]) {
  await writeOrder({ kind: 'place', taskId, orderedIds });
}

/**
 * Persist a sorted view's order as the manual order of the tasks in it: what a
 * drag on a sorted list does before the list flips to manual sort.
 */
export async function adoptTaskOrder(orderedIds: string[]) {
  await writeOrder({ kind: 'adopt', orderedIds });
}

async function writeOrder(write: OrderWrite) {
  await cancelTaskFetches();
  const prev = snapshotTaskLists();
  const { ranks, placement } = provisionalOrder(write);
  patchCachedOrder(ranks);
  const api = await getTasksApi();
  const error = await sendOrder(api, write, placement);
  if (error) restoreTaskLists(prev);
  // This write does not end in `invalidateTasks()`, so it stamps the time
  // itself. Without it the refetch below put the "updating" bar up over a
  // list the drop had already reordered (see lib/local-write.ts).
  noteLocalWrite();
  queryClient.invalidateQueries({ queryKey: taskKeys.all });
  refreshTaskWidgets();
  if (error) throw error;
}

/**
 * A drag that both re-files a task and re-orders its destination section: the
 * field patch and the new order land together, as one optimistic update and
 * one reconciling invalidate.
 *
 * This was `updateTask(id, input).then(() => reorderTasks(ids))`, and that
 * sequence is what made a move flash the whole list. `updateTask` patched the
 * cache and invalidated on its own, so the list re-seeded twice — both times
 * from a cache carrying the new *section* but the pre-drag `sort_order`, which
 * is the only thing that decides a row's position within it. The row landed in
 * the wrong slot, the list re-laid-out around it, and only the second write's
 * refetch put it where the finger had left it a second earlier.
 *
 * `orderedIds` is the destination section after the drop. With `adopt`, it is
 * instead the whole order a sorted view showed, which becomes the manual order
 * (see `adoptTaskOrder`).
 */
export async function moveTask(
  id: string,
  input: UpdateTaskInput,
  orderedIds: string[],
  opts: { adopt?: boolean } = {}
) {
  await cancelTaskFetches();
  const prev = snapshotTaskLists();
  const write: OrderWrite = opts.adopt
    ? { kind: 'adopt', orderedIds }
    : { kind: 'place', taskId: id, orderedIds };
  const { ranks, placement } = provisionalOrder(write);
  patchCachedTasks(new Map([[id, input]]));
  patchCachedOrder(ranks);
  try {
    const api = await getTasksApi();
    const { error, autoSync } = await api.update(id, input);
    if (error) throw error;
    notifyAutoSync(autoSync?.notice);
    // The move landed. The position is a second call because the server
    // reads the neighbours' keys itself (`place_task`), rather than taking a
    // key computed from this phone's cache.
    const orderError = await sendOrder(api, write, placement);
    if (orderError) throw orderError;
  } catch (e) {
    restoreTaskLists(prev);
    throw e;
  } finally {
    invalidateTasks();
  }
}
