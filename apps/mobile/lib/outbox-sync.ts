/**
 * Sends the offline write queue (`outbox-store.ts`) once the phone can reach
 * Supabase again. The rules it follows are in `outbox.ts`.
 *
 * In-app only: it needs the query cache. The widget's quick-add root can queue
 * a write but never sends one; the app does that the next time it runs.
 *
 * The queue is sent:
 * - once it has loaded at launch, and again when an expired token has been
 *   refreshed (the root layout restarts this on `live`),
 * - when NetInfo reports the phone going from offline to online,
 * - on every return to the foreground,
 * - a while after a write is queued while the phone still looks online (a
 *   timeout rather than airplane mode), and after an attempt that failed,
 * - before a direct write to a task with something queued
 *   (`guard-tasks-api.ts`).
 *
 * Only one pass runs at a time. A trigger that fires during one runs another
 * after it, so a write queued mid-pass is not left waiting.
 */
import { AppState } from 'react-native';
import { entryTaskId, rejectedMessage, replayVerdict, type OutboxEntry } from './outbox';
import { outboxStore } from './outbox-store';
import { getTasksApi, getUserId, supabase } from './supabase';
import { isOffline } from './connectivity';
import {
  currentConnectivity,
  startConnectivityWatch,
  subscribeConnectivity,
} from './connectivity-watch';
import { cachedTask, drawQueuedCreates, invalidateTasks } from './task-queries';
import { notifyAutoSync } from './auto-sync-notice';

/** The first wait before another attempt. It doubles on each failure. */
export const OUTBOX_RETRY_MS = 15_000;
/** The longest wait between attempts while the app stays open. */
export const OUTBOX_RETRY_MAX_MS = 5 * 60_000;

let running: Promise<void> | null = null;
let again = false;
let started = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let failures = 0;

/** Send the queue now, or after the pass already running. Never rejects. */
export function flushOutbox(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await flushOnce();
      } while (again);
    } catch {
      // Nothing was removed that was not sent, so a later pass can finish.
      retryLater();
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Try again in a while. Retries never stop: an unsent write is never dropped. */
function retryLater() {
  if (retryTimer || !started) return;
  const wait = Math.min(OUTBOX_RETRY_MS * 2 ** failures, OUTBOX_RETRY_MAX_MS);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void flushOutbox();
  }, wait);
}

function titleOf(entry: OutboxEntry): string | null {
  if (entry.op.kind === 'create') return entry.op.task.title;
  return cachedTask(entry.op.taskId)?.title ?? null;
}

async function flushOnce(): Promise<void> {
  await outboxStore.load();
  // Whether NetInfo is sure there is no network. Nothing would get out.
  if (isOffline(currentConnectivity())) return;
  const userId = await getUserId();
  if (!userId) return;
  const nextEntry = () => outboxStore.entries().find((e) => e.userId === userId);
  if (!nextEntry()) return;

  // `userId` is known even when the token has expired, so ask for the token
  // separately. Without one every write would fail with PGRST301
  // (`signed-in-fetch.ts`), so leave the queue alone and try later.
  const { data } = await supabase.auth.getSession();
  if (data.session?.user?.id !== userId) {
    failures += 1;
    retryLater();
    return;
  }

  const api = await getTasksApi();
  const messages: string[] = [];
  let settled = false;

  // Read from the store each time round, so a tick that Undo replaced while an
  // earlier write was in the air is not sent.
  for (let entry = nextEntry(); entry; entry = nextEntry()) {
    let error: unknown = null;
    let notice: string | null | undefined;
    try {
      if (entry.op.kind === 'create') {
        const result = await api.create(entry.op.input);
        error = result.error;
        notice = result.autoSync?.notice;
      } else if (entry.op.complete) {
        error = (await api.complete(entry.op.taskId, entry.queuedAt)).error;
      } else {
        error = (await api.reopen(entry.op.taskId, entry.op.restoreStatus)).error;
      }
    } catch (e) {
      error = e ?? new Error('unknown');
    }

    const verdict = replayVerdict(entry.op.kind, error);
    if (verdict === 'retry') {
      // Stop here, so the writes behind this one keep their order.
      failures += 1;
      retryLater();
      break;
    }
    failures = 0;
    settled = true;
    if (verdict === 'done') {
      // Saved after each one, so a kill mid-pass does not send it all again.
      await outboxStore.settle([entry.key]);
      // Status-sync ran just now, so its notice is said now.
      if (notice) notifyAutoSync(notice);
      continue;
    }
    // A refused create takes the task's later writes with it: they would fail
    // on a row that does not exist, and say so a second time.
    const taskId = entryTaskId(entry);
    messages.push(rejectedMessage(entry, titleOf(entry)));
    await outboxStore.settle(
      entry.op.kind === 'create'
        ? outboxStore.entries().filter((e) => entryTaskId(e) === taskId).map((e) => e.key)
        : [entry.key]
    );
  }

  // The refetch replaces the phone's guesses with the server's rows: a real
  // sort_order, the status-sync result, a repeating task's next occurrence, and
  // a refused write undone. It also re-arms widgets, reminders and the watch,
  // which a write made offline could not reach.
  if (settled) invalidateTasks();
  for (const message of messages) notifyAutoSync(message);
}

/**
 * Start sending. Called from the root layout while someone is signed in.
 * Returns the teardown.
 */
export function startOutboxSync(): () => void {
  started = true;
  failures = 0;
  startConnectivityWatch();
  outboxStore.setSender(flushOutbox);

  let known = new Set(outboxStore.entries().map((e) => e.key));
  void outboxStore.load().then(() => {
    known = new Set(outboxStore.entries().map((e) => e.key));
    // The persisted query cache may predate a write queued from the widget.
    void drawQueuedCreates();
    return flushOutbox();
  });

  const flushSoon = () => {
    // A new network or a returning user is a reason to try now, not to sit out
    // a wait that earlier failures made long.
    failures = 0;
    void flushOutbox();
  };

  let wasOffline = isOffline(currentConnectivity());
  const stopNet = subscribeConnectivity((state) => {
    const offline = isOffline(state);
    if (wasOffline && !offline) flushSoon();
    wasOffline = offline;
  });

  const appState = AppState.addEventListener('change', (state) => {
    if (state === 'active') flushSoon();
  });

  const stopStore = outboxStore.subscribe((entries) => {
    const added = entries.some((e) => !known.has(e.key));
    known = new Set(entries.map((e) => e.key));
    if (!added) return;
    // A create queued from quick-add has to appear in the list under it.
    void drawQueuedCreates();
    // Queued while the phone still looks online, so a request got no answer.
    // Try again in a while rather than at once, which would likely fail too.
    if (!isOffline(currentConnectivity())) retryLater();
  });

  return () => {
    started = false;
    stopNet();
    appState.remove();
    stopStore();
    outboxStore.setSender(null);
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };
}
