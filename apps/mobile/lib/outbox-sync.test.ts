/**
 * The replay of the offline write queue. Every way this goes wrong is silent on
 * a device: a write sent twice, sent out of order, dropped without a word, or
 * sent under the wrong account.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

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
vi.mock('react-native', () => ({
  AppState: { addEventListener: () => ({ remove: () => {} }) },
}));

const api = { create: vi.fn(), complete: vi.fn(), reopen: vi.fn() };
let userId: string | undefined = 'u1';
let session: { user: { id: string } } | null = { user: { id: 'u1' } };
vi.mock('./supabase', () => ({
  getTasksApi: async () => api,
  getUserId: async () => userId,
  supabase: { auth: { getSession: async () => ({ data: { session } }) } },
}));

let connectivity: { isConnected: boolean | null; isInternetReachable: boolean | null } | null =
  null;
vi.mock('./connectivity-watch', () => ({
  currentConnectivity: () => connectivity,
  startConnectivityWatch: () => {},
  subscribeConnectivity: () => () => {},
}));

const invalidateTasks = vi.fn();
vi.mock('./task-queries', () => ({
  cachedTask: (id: string) => ({ id, title: `title of ${id}` }),
  drawQueuedCreates: vi.fn(),
  invalidateTasks,
}));
const notifyAutoSync = vi.fn();
vi.mock('./auto-sync-notice', () => ({ notifyAutoSync }));

const { outboxStore } = await import('./outbox-store');
const { flushOutbox, startOutboxSync, OUTBOX_RETRY_MS } = await import('./outbox-sync');
const { provisionalTask } = await import('./outbox');

function createOp(id: string, title = id) {
  const input = { id, title };
  return { kind: 'create' as const, input, task: provisionalTask(input, 'u1') };
}
const completeOp = (taskId: string, complete = true) => ({
  kind: 'complete' as const,
  taskId,
  complete,
});

beforeEach(async () => {
  await outboxStore.settle(outboxStore.entries().map((e) => e.key));
  vi.clearAllMocks();
  userId = 'u1';
  session = { user: { id: 'u1' } };
  connectivity = null;
  api.create.mockResolvedValue({ data: {}, error: null });
  api.complete.mockResolvedValue({ data: {}, error: null });
  api.reopen.mockResolvedValue({ data: {}, error: null });
});

describe('flushOutbox', () => {
  it('sends every entry in the order it was queued, then refetches once', async () => {
    const calls: string[] = [];
    api.create.mockImplementation(async (input: { id: string }) => {
      calls.push(`create ${input.id}`);
      return { data: {}, error: null };
    });
    api.complete.mockImplementation(async (id: string) => {
      calls.push(`complete ${id}`);
      return { data: {}, error: null };
    });
    await outboxStore.add('u1', createOp('a'));
    await outboxStore.add('u1', completeOp('a'));
    await outboxStore.add('u1', createOp('b'));

    await flushOutbox();

    expect(calls).toEqual(['create a', 'complete a', 'create b']);
    expect(outboxStore.entries()).toEqual([]);
    expect(invalidateTasks).toHaveBeenCalledTimes(1);
  });

  it('sends a reopen with the status to go back to', async () => {
    await outboxStore.add('u1', { ...completeOp('a', false), restoreStatus: 'next' });
    await flushOutbox();
    expect(api.reopen).toHaveBeenCalledWith('a', 'next');
  });

  it('sends nothing while NetInfo says there is no network', async () => {
    connectivity = { isConnected: false, isInternetReachable: false };
    await outboxStore.add('u1', createOp('a'));
    await flushOutbox();
    expect(api.create).not.toHaveBeenCalled();
    expect(outboxStore.entries()).toHaveLength(1);
  });

  it('stops at a write that got no answer, and keeps the rest behind it', async () => {
    api.create.mockResolvedValueOnce({ data: null, error: { code: '', message: 'Network request failed' } });
    await outboxStore.add('u1', createOp('a'));
    await outboxStore.add('u1', completeOp('a'));

    await flushOutbox();

    expect(api.complete).not.toHaveBeenCalled();
    expect(outboxStore.entries()).toHaveLength(2);
    expect(invalidateTasks).not.toHaveBeenCalled();
    expect(notifyAutoSync).not.toHaveBeenCalled();
  });

  it('counts a create that already landed as sent', async () => {
    api.create.mockResolvedValueOnce({ data: null, error: { code: '23505' } });
    await outboxStore.add('u1', createOp('a'));
    await flushOutbox();
    expect(outboxStore.entries()).toEqual([]);
    expect(notifyAutoSync).not.toHaveBeenCalled();
  });

  it("drops a refused create with the task's later writes, and says so once", async () => {
    api.create.mockResolvedValueOnce({ data: null, error: { code: '23503' } });
    await outboxStore.add('u1', createOp('a', 'Buy milk'));
    await outboxStore.add('u1', completeOp('a'));
    await outboxStore.add('u1', createOp('b'));

    await flushOutbox();

    expect(api.complete).not.toHaveBeenCalled();
    expect(api.create).toHaveBeenCalledTimes(2);
    expect(outboxStore.entries()).toEqual([]);
    expect(notifyAutoSync).toHaveBeenCalledTimes(1);
    expect(notifyAutoSync.mock.calls[0][0]).toContain('Buy milk');
    // The refetch takes the refused task out of the lists.
    expect(invalidateTasks).toHaveBeenCalledTimes(1);
  });

  it('never gives up on a write that gets no answer', async () => {
    api.complete.mockResolvedValue({ data: null, error: { code: '' } });
    await outboxStore.add('u1', completeOp('a'));
    for (let i = 0; i < 50; i++) await flushOutbox();
    expect(outboxStore.entries()).toHaveLength(1);
    expect(notifyAutoSync).not.toHaveBeenCalled();
  });

  it('waits for a session rather than sending as nobody', async () => {
    session = null;
    await outboxStore.add('u1', completeOp('a'));
    await flushOutbox();
    expect(api.complete).not.toHaveBeenCalled();
    expect(outboxStore.entries()).toHaveLength(1);
  });

  it('sends the time the task was ticked off, not the time it synced', async () => {
    await outboxStore.add('u1', completeOp('a'), new Date('2026-12-05T23:00:00.000Z'));
    await flushOutbox();
    expect(api.complete).toHaveBeenCalledWith('a', '2026-12-05T23:00:00.000Z');
  });

  it('sends the Undo after a tick that was already in the air', async () => {
    const calls: string[] = [];
    api.complete.mockImplementationOnce(async () => {
      calls.push('complete');
      await outboxStore.add('u1', completeOp('a', false));
      return { data: {}, error: null };
    });
    api.reopen.mockImplementationOnce(async () => {
      calls.push('reopen');
      return { data: {}, error: null };
    });
    await outboxStore.add('u1', completeOp('a'));
    await flushOutbox();
    expect(calls).toEqual(['complete', 'reopen']);
    expect(outboxStore.entries()).toEqual([]);
  });

  it("leaves another account's writes alone", async () => {
    await outboxStore.add('someone-else', createOp('a'));
    await flushOutbox();
    expect(api.create).not.toHaveBeenCalled();
    expect(outboxStore.entries()).toHaveLength(1);
  });

  it('says what status-sync did at replay', async () => {
    api.create.mockResolvedValueOnce({
      data: {},
      error: null,
      autoSync: { notice: 'Moved to Next' },
    });
    await outboxStore.add('u1', createOp('a'));
    await flushOutbox();
    expect(notifyAutoSync).toHaveBeenCalledWith('Moved to Next');
  });

  it('runs one replay at a time, and picks up a write queued during it', async () => {
    let release!: () => void;
    api.create.mockImplementationOnce(
      () =>
        new Promise((res) => {
          release = () => res({ data: {}, error: null });
        })
    );
    await outboxStore.add('u1', createOp('a'));
    const first = flushOutbox();
    await vi.waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    await outboxStore.add('u1', createOp('b'));
    const second = flushOutbox();
    release();
    await Promise.all([first, second]);
    expect(api.create.mock.calls.map((c) => c[0].id)).toEqual(['a', 'b']);
    expect(outboxStore.entries()).toEqual([]);
  });
});

describe('startOutboxSync', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('tries again by itself after an attempt that got no answer', async () => {
    api.complete.mockResolvedValueOnce({ data: null, error: { code: '' } });
    await outboxStore.add('u1', completeOp('a'));
    const stop = startOutboxSync();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.complete).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(OUTBOX_RETRY_MS * 2);
    expect(api.complete).toHaveBeenCalledTimes(2);
    expect(outboxStore.entries()).toEqual([]);
    stop();
  });

  // The root layout tears this down and starts it again when an expired token
  // has been refreshed.
  it('sends at once when started again with a good token', async () => {
    session = null;
    await outboxStore.add('u1', completeOp('a'));
    const stop = startOutboxSync();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.complete).not.toHaveBeenCalled();

    session = { user: { id: 'u1' } };
    stop();
    const stopAgain = startOutboxSync();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.complete).toHaveBeenCalledTimes(1);
    expect(outboxStore.entries()).toEqual([]);
    stopAgain();
  });

  it('stops once torn down', async () => {
    api.complete.mockResolvedValue({ data: null, error: { code: '' } });
    await outboxStore.add('u1', completeOp('a'));
    const stop = startOutboxSync();
    await vi.advanceTimersByTimeAsync(0);
    stop();
    await vi.advanceTimersByTimeAsync(OUTBOX_RETRY_MS * 100);
    expect(api.complete).toHaveBeenCalledTimes(1);
  });
});
