/**
 * Writes made with no network: a completion is queued instead of rolled back,
 * and a task created offline is drawn into the cached lists that would show it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { Task } from '@do-done/shared';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, gcTime: Infinity } },
});
vi.mock('./query-client', () => ({ queryClient }));

const memory = new Map<string, string>();
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (k: string) => memory.get(k) ?? null,
    setItem: async (k: string, v: string) => {
      memory.set(k, v);
    },
    removeItem: async (k: string) => {
      memory.delete(k);
    },
  },
}));

const complete = vi.fn();
const reopen = vi.fn();
vi.mock('./supabase', () => ({
  getTasksApi: async () => ({ complete, reopen }),
  getProjectsApi: async () => ({}),
  getUserId: async () => 'u1',
}));

let connectivity: { isConnected: boolean | null; isInternetReachable: boolean | null } | null =
  null;
vi.mock('./connectivity-watch', () => ({
  currentConnectivity: () => connectivity,
}));

vi.mock('./widgets', () => ({ refreshTaskWidgets: vi.fn() }));
vi.mock('./location-queries', () => ({ scheduleGeofenceSync: vi.fn() }));
vi.mock('./task-reminders', () => ({ scheduleTaskReminderSync: vi.fn() }));
vi.mock('./wear', () => ({ scheduleWatchSync: vi.fn() }));

const { taskKeys, toggleComplete, drawQueuedCreates, withOutbox } = await import('./task-queries');
const { outboxStore } = await import('./outbox-store');
const { provisionalTask } = await import('./outbox');

let n = 0;
let TASK_ID = '';

function seed(key: readonly unknown[], ...tasks: Partial<Task>[]) {
  queryClient.setQueryData(
    key,
    tasks.map((t) => ({ title: t.id, status: 'not_started', ...t }) as Task)
  );
}
const ids = (key: readonly unknown[]) =>
  (queryClient.getQueryData<Task[]>(key) ?? []).map((t) => t.id);

beforeEach(async () => {
  queryClient.clear();
  await outboxStore.settle(outboxStore.entries().map((e) => e.key));
  vi.clearAllMocks();
  connectivity = null;
  TASK_ID = `task-${++n}`;
});

describe('toggleComplete with no answer from the server', () => {
  it('queues the completion when there is no network, and sends nothing', async () => {
    connectivity = { isConnected: false, isInternetReachable: false };
    seed(taskKeys.today(), { id: TASK_ID }, { id: 'other' });

    await toggleComplete(TASK_ID, true);

    expect(complete).not.toHaveBeenCalled();
    expect(ids(taskKeys.today())).toEqual(['other']);
    expect(outboxStore.entries().map((e) => e.op)).toEqual([
      { kind: 'complete', taskId: TASK_ID, complete: true, restoreStatus: undefined },
    ]);
  });

  it('queues a completion whose request failed to connect', async () => {
    complete.mockResolvedValueOnce({ data: null, error: { code: '', message: 'Network request failed' } });
    seed(taskKeys.today(), { id: TASK_ID }, { id: 'other' });

    await toggleComplete(TASK_ID, true);

    expect(ids(taskKeys.today())).toEqual(['other']);
    expect(outboxStore.entries()).toHaveLength(1);
  });

  it('still rolls back a completion the server refused', async () => {
    complete.mockResolvedValueOnce({ data: null, error: { code: '23514', message: 'check' } });
    seed(taskKeys.today(), { id: TASK_ID }, { id: 'other' });

    await expect(toggleComplete(TASK_ID, true)).rejects.toMatchObject({ code: '23514' });

    expect(ids(taskKeys.today())).toEqual([TASK_ID, 'other']);
    expect(outboxStore.entries()).toEqual([]);
  });

  it('keeps only the Undo when both are queued', async () => {
    connectivity = { isConnected: false, isInternetReachable: false };
    seed(taskKeys.today(), { id: TASK_ID });

    await toggleComplete(TASK_ID, true);
    await toggleComplete(TASK_ID, false, { restoreStatus: 'next' });

    expect(outboxStore.entries().map((e) => e.op)).toEqual([
      { kind: 'complete', taskId: TASK_ID, complete: false, restoreStatus: 'next' },
    ]);
  });
});

describe('a write to a task with something already queued', () => {
  it('queues an Undo behind the tick instead of overtaking it', async () => {
    complete.mockResolvedValueOnce({ data: null, error: { code: '' } });
    seed(taskKeys.today(), { id: TASK_ID });
    await toggleComplete(TASK_ID, true);

    // The network is back, but the tick has not been sent yet.
    await toggleComplete(TASK_ID, false, { restoreStatus: 'next' });

    expect(reopen).not.toHaveBeenCalled();
    expect(outboxStore.entries().map((e) => e.op)).toMatchObject([{ complete: false }]);
  });
});

describe('withOutbox', () => {
  it('keeps a queued tick through a refetch', async () => {
    await outboxStore.add('u1', { kind: 'complete', taskId: TASK_ID, complete: true });
    const open = { id: TASK_ID, status: 'next' } as Task;
    expect(await withOutbox([open], { kind: 'inbox' })).toEqual([]);
    expect((await withOutbox([open], { kind: 'other' }))[0].status).toBe('done');
  });
});

describe('drawQueuedCreates', () => {
  it('adds a task created offline to the lists that would show it, once', async () => {
    seed(taskKeys.inbox(), { id: 'old', status: 'inbox' });
    seed(taskKeys.project('p1'), { id: 'p1-task', project_id: 'p1' });
    seed(taskKeys.project('p2'), { id: 'p2-task', project_id: 'p2' });
    const input = { id: TASK_ID, title: 'Buy milk', project_id: 'p1' };
    await outboxStore.add('u1', { kind: 'create', input, task: provisionalTask(input, 'u1') });

    await drawQueuedCreates();
    await drawQueuedCreates();

    expect(ids(taskKeys.inbox())).toEqual([TASK_ID, 'old']);
    expect(ids(taskKeys.project('p1'))).toEqual([TASK_ID, 'p1-task']);
    expect(ids(taskKeys.project('p2'))).toEqual(['p2-task']);
  });

  it('does not bring back a task that was added and then ticked off offline', async () => {
    connectivity = { isConnected: false, isInternetReachable: false };
    seed(taskKeys.inbox(), { id: 'old', status: 'inbox' });
    seed(taskKeys.everything(), { id: 'old', status: 'inbox' });
    const input = { id: TASK_ID, title: 'Buy milk' };
    await outboxStore.add('u1', { kind: 'create', input, task: provisionalTask(input, 'u1') });
    await drawQueuedCreates();
    await toggleComplete(TASK_ID, true);

    // Anything queued next draws the creates again.
    await drawQueuedCreates();

    expect(ids(taskKeys.inbox())).toEqual(['old']);
    const row = (queryClient.getQueryData<Task[]>(taskKeys.everything()) ?? []).find(
      (t) => t.id === TASK_ID
    );
    // The list that holds finished tasks may have it, but never as open.
    expect(row?.status ?? 'done').toBe('done');
  });

  it('leaves a row alone while its completion is still animating', async () => {
    const input = { id: TASK_ID, title: 'Buy milk' };
    const task = provisionalTask(input, 'u1');
    seed(taskKeys.inbox(), task);
    await outboxStore.add('u1', { kind: 'create', input, task });
    await outboxStore.add('u1', { kind: 'complete', taskId: TASK_ID, complete: true });
    await drawQueuedCreates();
    expect(ids(taskKeys.inbox())).toEqual([TASK_ID]);
  });
});
