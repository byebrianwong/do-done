/**
 * Keeps a direct write from overtaking a queued one.
 *
 * A task can have writes waiting in the offline queue while the phone already
 * looks online again. Writing to it directly then goes wrong in both orders:
 * deleting a task whose create is still queued deletes nothing, and the replay
 * brings the task back; an edit that reopens a task is undone by the older
 * queued tick. So `update`, `delete` and `bulkUpdate` first send what is
 * queued for the task, and fail if that cannot be sent, the way they fail with
 * no network at all.
 *
 * - `complete` and `reopen` are not guarded. `toggleComplete` puts those behind
 *   the queued writes instead, and the replay itself calls them.
 * - A Proxy rather than a subclass, because `TasksApi`'s methods call each
 *   other. `complete` goes through `update`, so a subclass would make the
 *   replay wait for itself. Here the inner calls reach the plain object.
 */
import type { TasksApi } from '@do-done/api-client';
import { outboxStore, type OutboxStore } from './outbox-store';

export const NOT_SYNCED_MESSAGE =
  "This task hasn't synced yet. Try again once you're back online.";

export function guardTasksApi(
  api: TasksApi,
  store: Pick<OutboxStore, 'sendFirst'> = outboxStore
): TasksApi {
  const sendFirst = async (ids: string[]) => {
    if (!(await store.sendFirst(ids))) throw new Error(NOT_SYNCED_MESSAGE);
  };
  const update: TasksApi['update'] = async (id, ...rest) => {
    await sendFirst([id]);
    return api.update(id, ...rest);
  };
  const remove: TasksApi['delete'] = async (id) => {
    await sendFirst([id]);
    return api.delete(id);
  };
  const bulkUpdate: TasksApi['bulkUpdate'] = async (updates) => {
    await sendFirst(updates.map((u) => u.id));
    return api.bulkUpdate(updates);
  };
  const guarded: Record<string, unknown> = { update, delete: remove, bulkUpdate };
  return new Proxy(api, {
    get(target, prop) {
      if (typeof prop === 'string' && Object.hasOwn(guarded, prop)) return guarded[prop];
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
