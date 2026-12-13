/**
 * The rules of the offline write queue (the "outbox"). Pure, so the node suite
 * covers them; the storage is `outbox-store.ts` and the replay is
 * `outbox-sync.ts`.
 *
 * A write that cannot reach Supabase is kept on the phone and sent later,
 * instead of failing. Two writes go through it so far:
 *
 * - **Creating a task from quick-add.** The task gets its id on the phone
 *   (`newClientId`), so the row can be drawn, completed and replayed before
 *   the server has seen it.
 * - **Completing or reopening a task.**
 *
 * Every queued write is replayed through the same `TasksApi` call it would
 * have made online. So status-sync, a subtask's inherited project and the
 * pantry still run, just at replay time. Until then the row on screen is the
 * phone's guess (`provisionalTask`).
 */
import type { CreateTaskInput, Task, TaskStatus } from '@do-done/shared';

export type OutboxOp =
  | {
      kind: 'create';
      /** What `TasksApi.create` is sent at replay. Always names its id. */
      input: CreateTaskInput & { id: string };
      /** The row drawn until the server answers. */
      task: Task;
    }
  | {
      kind: 'complete';
      taskId: string;
      /** True to complete, false to reopen. */
      complete: boolean;
      /** Reopening only: the status to go back to. */
      restoreStatus?: TaskStatus;
    };

export interface OutboxEntry {
  /** Unique per entry, so a settled entry can be removed by key. */
  key: string;
  /** The account that made the write. Only that account replays it. */
  userId: string;
  queuedAt: string;
  op: OutboxOp;
}

/** The task an entry writes to. */
export function entryTaskId(entry: OutboxEntry): string {
  return entry.op.kind === 'create' ? entry.op.input.id : entry.op.taskId;
}

/**
 * Add an entry to the queue.
 *
 * A completion replaces any earlier completion of the same task still in the
 * queue. Both are absolute ("done", "open"), so only the last one matters, and
 * replaying both would send a complete and a reopen for one tap of Undo.
 */
export function addEntry(queue: OutboxEntry[], entry: OutboxEntry): OutboxEntry[] {
  if (entry.op.kind !== 'complete') return [...queue, entry];
  const taskId = entry.op.taskId;
  return [
    ...queue.filter((e) => !(e.op.kind === 'complete' && e.op.taskId === taskId)),
    entry,
  ];
}

/**
 * What to do with an entry after one replay.
 *
 * - `done`: the server has it. Remove the entry.
 * - `retry`: nothing says the server refused it. Keep the entry, and stop
 *   replaying for now, so later writes stay behind it.
 * - `reject`: the database answered and refused (a check constraint, a project
 *   deleted on another device). Sending it again will fail the same way, so
 *   the entry is dropped and the user is told.
 */
export type ReplayVerdict = 'done' | 'retry' | 'reject';

/**
 * Codes that say the database could not take the write right now, not that the
 * write is wrong: connection trouble (08, PGRST0xx), a lost race (40), no
 * resources (53), a cancelled or timed-out statement or a restart (57), and an
 * expired or not-yet-valid token (PGRST3xx).
 */
const TEMPORARY_CODE = /^(08|40|53|57|PGRST[03])/;

/**
 * Read the result of one write. Pass the error it returned or threw.
 *
 * Only a code from Postgres or PostgREST proves a refusal. A failed fetch comes
 * back from postgrest-js with an empty code, and a gateway error page (a 502 or
 * 522 during an outage) with no code at all. Both are retried, for as long as
 * it takes: giving up would drop what the user wrote because a network was bad.
 */
export function replayVerdict(kind: OutboxOp['kind'], error: unknown): ReplayVerdict {
  if (!error) return 'done';
  const code = (error as { code?: unknown }).code;
  if (typeof code !== 'string' || code === '') return 'retry';
  // The create already landed. Either an earlier attempt got through and lost
  // its reply, or the row has since been deleted on another device. Both mean
  // there is nothing left to send.
  if (kind === 'create' && code === '23505') return 'done';
  return TEMPORARY_CODE.test(code) ? 'retry' : 'reject';
}

/** The lists a pending write can be drawn into. One per cached list query. */
export type OutboxScope =
  | { kind: 'today'; datedThrough: string }
  | { kind: 'inbox' }
  | { kind: 'everything' }
  | { kind: 'project'; projectId: string }
  | { kind: 'day'; day: string }
  | { kind: 'completed' }
  /** Tags, search and shopping lists: queued completions only, no new rows. */
  | { kind: 'other' };

/** Lists whose query returns open tasks only. */
const OPEN_ONLY: ReadonlySet<OutboxScope['kind']> = new Set(['inbox', 'today', 'day']);

function isOpen(task: Task): boolean {
  return task.status !== 'done' && task.status !== 'cancelled';
}

/** Would the list's own query have returned this task? */
export function scopeIncludes(scope: OutboxScope, task: Task): boolean {
  // A shopping-list item never appears in a task list.
  if (task.is_list_item) return false;
  switch (scope.kind) {
    case 'everything':
      return true;
    case 'inbox':
      return task.status === 'inbox';
    case 'project':
      return task.project_id === scope.projectId;
    case 'completed':
      return task.status === 'done';
    case 'other':
      return false;
    case 'day':
      return (
        isOpen(task) &&
        (task.scheduled_date === scope.day || task.deadline_date === scope.day)
      );
    case 'today':
      return (
        isOpen(task) &&
        ((task.scheduled_date != null && task.scheduled_date <= scope.datedThrough) ||
          (task.deadline_date != null && task.deadline_date <= scope.datedThrough))
      );
  }
}

/**
 * The fields a completion changes. Same rule as `completionPatch` in
 * `task-queries.ts` and `TasksApi.reopen`.
 */
function completionFields(
  op: Extract<OutboxOp, { kind: 'complete' }>,
  queuedAt: string
): Pick<Task, 'status' | 'completed_at'> {
  if (op.complete) return { status: 'done', completed_at: queuedAt };
  return {
    status:
      op.restoreStatus && op.restoreStatus !== 'done'
        ? op.restoreStatus
        : 'not_started',
    completed_at: null,
  };
}

/**
 * The queued creates, each with its row as the rest of the queue leaves it.
 *
 * A task can be added and ticked off before either write is sent. Drawn from
 * its create alone it would come back as open.
 */
export function createsAsTheyStand(entries: readonly OutboxEntry[]): OutboxEntry[] {
  const out: OutboxEntry[] = [];
  for (const entry of entries) {
    if (entry.op.kind !== 'create') continue;
    let task = entry.op.task;
    for (const later of entries) {
      if (later.op.kind !== 'complete' || later.op.taskId !== task.id) continue;
      task = { ...task, ...completionFields(later.op, later.queuedAt) };
    }
    out.push(task === entry.op.task ? entry : { ...entry, op: { ...entry.op, task } });
  }
  return out;
}

/**
 * The list as it will be once the queue has replayed.
 *
 * A refetch that lands before the replay would otherwise put back what the
 * server still holds: the queued task missing, the completed task open. So
 * every list query passes its rows through this.
 *
 * - A queued create is added when the list's query would have returned it and
 *   the server has not sent it yet.
 * - A queued completion is applied to the row. Inbox, Today and a day drop a
 *   completed row, because their queries return open tasks only and the Tasks
 *   tab badge counts the inbox cache directly. The other lists keep done rows
 *   and leave hiding them to the view's own filter.
 *
 * `userId` is whose lists these are. Another account's queued writes stay out
 * of them, and with no user nothing is applied.
 *
 * Returns the same array when nothing changes, so TanStack's structural
 * sharing keeps every row as it was.
 */
export function overlayOutbox(
  rows: Task[],
  scope: OutboxScope,
  entries: readonly OutboxEntry[],
  userId: string | undefined
): Task[] {
  const mine = userId ? entries.filter((e) => e.userId === userId) : [];
  if (mine.length === 0) return rows;

  let out = rows;
  const present = new Set(rows.map((t) => t.id));
  const added: Task[] = [];
  for (const entry of createsAsTheyStand(mine)) {
    if (entry.op.kind !== 'create') continue;
    const task = entry.op.task;
    if (present.has(task.id) || !scopeIncludes(scope, task)) continue;
    added.push(task);
    present.add(task.id);
  }
  // Newest first, which is where a new top-level task goes in the task order.
  if (added.length > 0) out = [...added.reverse(), ...out];

  for (const entry of mine) {
    if (entry.op.kind !== 'complete') continue;
    const op = entry.op;
    if (!present.has(op.taskId)) continue;
    const fields = completionFields(op, entry.queuedAt);
    const drop =
      (op.complete && OPEN_ONLY.has(scope.kind)) ||
      (!op.complete && scope.kind === 'completed');
    out = drop
      ? out.filter((t) => t.id !== op.taskId)
      : out.map((t) => (t.id === op.taskId ? { ...t, ...fields } : t));
  }
  return out;
}

/**
 * The row a queued create is drawn as, from the input it will be sent with.
 * The same defaults `TasksApi.create` would get from the table.
 *
 * `sort_order` puts it first, newest first: a placeholder until the server's
 * `task_place_new` trigger gives it a real key, which also puts a new
 * top-level task first. It is a plain number so the persisted cache can hold
 * it as JSON.
 *
 * `isListItem` is true when the project is a shopping list. The database sets
 * that flag by trigger, so the phone has to work it out or the item would show
 * up among the tasks until it synced.
 */
export function provisionalTask(
  input: CreateTaskInput & { id: string },
  userId: string,
  { now = new Date(), isListItem = false }: { now?: Date; isListItem?: boolean } = {}
): Task {
  const iso = now.toISOString();
  return {
    id: input.id,
    user_id: userId,
    title: input.title,
    description: input.description ?? null,
    status: input.status ?? 'inbox',
    priority: input.priority ?? 'p4',
    project_id: input.project_id ?? null,
    scheduled_date: input.scheduled_date ?? null,
    scheduled_time: input.scheduled_time ?? null,
    deadline_date: input.deadline_date ?? null,
    deadline_time: input.deadline_time ?? null,
    duration_minutes: input.duration_minutes ?? null,
    recurrence_rule: input.recurrence_rule ?? null,
    calendar_event_id: null,
    tags: input.tags ?? [],
    parent_task_id: input.parent_task_id ?? null,
    depth: 0,
    sort_order: -now.getTime(),
    focus_override: null,
    created_at: iso,
    updated_at: iso,
    completed_at: null,
    ...(isListItem ? { is_list_item: true } : {}),
  };
}

/**
 * A v4 uuid for a task created on the phone.
 *
 * Uses `crypto.getRandomValues`, which `web-crypto-polyfill.ts` installs on
 * builds that have expo-crypto. Older builds fall back to `Math.random`. That
 * is not cryptographic, but the id is not a secret, and two of one user's tasks
 * will not realistically collide.
 */
export function newClientId(): string {
  const bytes = new Uint8Array(16);
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } })
    .crypto;
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The line shown when a queued write is refused at replay. */
export function rejectedMessage(entry: OutboxEntry, title: string | null): string {
  const name = title ? `“${title}”` : 'a task';
  return entry.op.kind === 'create'
    ? `Couldn't sync ${name}. It was added offline and the server refused it.`
    : `Couldn't sync a change to ${name}. It was made offline and the server refused it.`;
}

/** Said when quick-add saves a task to the queue instead of sending it. */
// Short enough for the toast's two lines beside the add button.
export const QUEUED_CREATE_MESSAGE =
  "Saved on this phone. It will sync when you're online.";
