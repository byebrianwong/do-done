import { describe, it, expect, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));

const { createOutboxStore, OUTBOX_STORAGE_KEY } = await import('./outbox-store');

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: vi.fn(async (k: string) => data.get(k) ?? null),
    setItem: vi.fn(async (k: string, v: string) => {
      data.set(k, v);
    }),
    removeItem: vi.fn(async (k: string) => {
      data.delete(k);
    }),
  };
}

const done = (taskId: string) => ({ kind: 'complete' as const, taskId, complete: true });

describe('outbox store', () => {
  it('saves what it queues', async () => {
    const storage = memoryStorage();
    const store = createOutboxStore(storage);
    await store.add('u1', done('t1'));
    const saved = JSON.parse(storage.data.get(OUTBOX_STORAGE_KEY)!);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ userId: 'u1', op: done('t1') });
  });

  it('reads back a queue saved by an earlier launch', async () => {
    const storage = memoryStorage();
    await createOutboxStore(storage).add('u1', done('t1'));
    const next = createOutboxStore(storage);
    expect(next.entries()).toHaveLength(0);
    await next.load();
    expect(next.entries().map((e) => e.op)).toEqual([done('t1')]);
  });

  it('keeps both of two writes queued in the same tick', async () => {
    const storage = memoryStorage();
    const store = createOutboxStore(storage);
    await Promise.all([store.add('u1', done('t1')), store.add('u1', done('t2'))]);
    expect(store.entries().map((e) => (e.op as { taskId: string }).taskId)).toEqual(['t1', 't2']);
    expect(JSON.parse(storage.data.get(OUTBOX_STORAGE_KEY)!)).toHaveLength(2);
  });

  it('removes settled entries, and the storage key once empty', async () => {
    const storage = memoryStorage();
    const store = createOutboxStore(storage);
    const a = await store.add('u1', done('t1'));
    const b = await store.add('u1', done('t2'));
    await store.settle([a.key]);
    expect(store.entries()).toEqual([b]);
    await store.settle([b.key]);
    expect(storage.data.has(OUTBOX_STORAGE_KEY)).toBe(false);
  });

  it('sends what is queued for a task before a direct write to it', async () => {
    const store = createOutboxStore(memoryStorage());
    const a = await store.add('u1', done('t1'));
    const sender = vi.fn(async () => store.settle([a.key]));
    store.setSender(sender);

    expect(await store.sendFirst(['unrelated'])).toBe(true);
    expect(sender).not.toHaveBeenCalled();
    expect(await store.sendFirst(['t1'])).toBe(true);
    expect(sender).toHaveBeenCalledTimes(1);
  });

  it('says so when a queued write could not be sent', async () => {
    const store = createOutboxStore(memoryStorage());
    await store.add('u1', done('t1'));
    expect(await store.sendFirst(['t1'])).toBe(false);
    store.setSender(async () => {});
    expect(await store.sendFirst(['t1'])).toBe(false);
    expect(await store.hasWritesTo('t1')).toBe(true);
  });

  it('tells listeners about each change', async () => {
    const store = createOutboxStore(memoryStorage());
    const heard: number[] = [];
    const stop = store.subscribe((entries) => heard.push(entries.length));
    const a = await store.add('u1', done('t1'));
    await store.settle([a.key]);
    stop();
    await store.add('u1', done('t2'));
    expect(heard).toEqual([1, 0]);
  });

  it('starts empty from storage it cannot parse', async () => {
    const store = createOutboxStore(memoryStorage({ [OUTBOX_STORAGE_KEY]: '{not json' }));
    await store.load();
    expect(store.entries()).toEqual([]);
  });
});
