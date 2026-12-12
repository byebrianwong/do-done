/**
 * Where the offline write queue is kept: AsyncStorage, mirrored in memory.
 *
 * Persisted because the point of the queue is to survive the app being closed
 * while offline. A queue held only in memory would lose a task typed on the
 * train the moment Android killed the process.
 *
 * This file must stay safe to import from the widget's quick-add root
 * (`quick-add-root.tsx`): no query client, no Supabase, nothing that needs the
 * in-app React tree. That root shares the JS runtime with the app, so an entry
 * it queues is in the same memory mirror, and the app replays it on its next
 * foreground. The replay itself is `outbox-sync.ts`.
 *
 * There is no "clear". Each entry names its account, and only that account
 * sends it or sees it, so signing out keeps the unsent writes for the next
 * time that account signs in.
 *
 * Every change goes through one promise chain, so two writes queued in the
 * same tick cannot read the same old list and drop one another.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { addEntry, entryTaskId, newClientId, type OutboxEntry, type OutboxOp } from './outbox';

export const OUTBOX_STORAGE_KEY = 'dodone:outbox:v1';

export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

function parse(raw: string | null): OutboxEntry[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as unknown;
    return Array.isArray(value) ? (value as OutboxEntry[]) : [];
  } catch {
    return [];
  }
}

/** A store over one storage. The app uses the single one below; tests build their own. */
export function createOutboxStore(storage: KeyValueStorage) {
  let entries: OutboxEntry[] = [];
  let loaded: Promise<void> | null = null;
  let chain: Promise<unknown> = Promise.resolve();
  let sender: (() => Promise<void>) | null = null;
  const listeners = new Set<(entries: readonly OutboxEntry[]) => void>();

  function load(): Promise<void> {
    if (!loaded) {
      loaded = storage
        .getItem(OUTBOX_STORAGE_KEY)
        .then((raw) => {
          // Anything queued before the read finished is kept, after what was stored.
          const stored = parse(raw);
          const known = new Set(stored.map((e) => e.key));
          entries = [...stored, ...entries.filter((e) => !known.has(e.key))];
        })
        .catch(() => {});
    }
    return loaded;
  }

  /** Run one change after every earlier one, then save and tell listeners. */
  function change(fn: (current: OutboxEntry[]) => OutboxEntry[]): Promise<void> {
    const next = chain.then(async () => {
      await load();
      const before = entries;
      entries = fn(entries);
      if (entries === before) return;
      try {
        if (entries.length === 0) await storage.removeItem(OUTBOX_STORAGE_KEY);
        else await storage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(entries));
      } catch {
        // A failed save leaves the memory copy, which still replays this
        // launch. Losing it to a later kill is the same as never having
        // queued it, which is where we would be without the queue.
      }
      for (const listener of listeners) listener(entries);
    });
    chain = next.catch(() => {});
    return next;
  }

  return {
    /** Read the stored queue once. Safe to call from every caller. */
    load,
    /** The queue as it stands. Empty until `load` has finished. */
    entries(): readonly OutboxEntry[] {
      return entries;
    },
    /** Queue a write for `userId`. Resolves once it is saved. */
    async add(userId: string, op: OutboxOp, now: Date = new Date()): Promise<OutboxEntry> {
      const entry: OutboxEntry = {
        key: newClientId(),
        userId,
        queuedAt: now.toISOString(),
        op,
      };
      await change((current) => addEntry(current, entry));
      return entry;
    },
    /** Remove entries that were sent or refused. */
    settle(keys: readonly string[]): Promise<void> {
      const gone = new Set(keys);
      return change((current) =>
        current.some((e) => gone.has(e.key)) ? current.filter((e) => !gone.has(e.key)) : current
      );
    },
    /** Is any write to this task still waiting? */
    async hasWritesTo(taskId: string): Promise<boolean> {
      await load();
      return entries.some((e) => entryTaskId(e) === taskId);
    },
    /** Who sends the queue. Set by `outbox-sync.ts` while the app is running. */
    setSender(next: (() => Promise<void>) | null): void {
      sender = next;
    },
    /**
     * Send whatever is queued for these tasks before a direct write to them.
     * Resolves to false when something is still waiting afterwards. See
     * `guard-tasks-api.ts`.
     */
    async sendFirst(taskIds: readonly string[]): Promise<boolean> {
      await load();
      const ids = new Set(taskIds);
      const waiting = () => entries.some((e) => ids.has(entryTaskId(e)));
      if (!waiting()) return true;
      await sender?.();
      return !waiting();
    },
    /** Hear about every saved change. Returns the unsubscribe. */
    subscribe(listener: (entries: readonly OutboxEntry[]) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type OutboxStore = ReturnType<typeof createOutboxStore>;

export const outboxStore = createOutboxStore(AsyncStorage);
