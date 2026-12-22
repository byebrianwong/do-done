/**
 * Undo for a reschedule and for the bulk bar.
 *
 * Each test does the write, lets the refetch drop the row the way the server
 * would, and then undoes it. The row has to be back in its list on the tap, and
 * the server has to be sent the old values.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { Task } from '@do-done/shared';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, gcTime: Infinity } },
});
vi.mock('./query-client', () => ({ queryClient }));

const api = {
  update: vi.fn(),
  bulkUpdate: vi.fn(),
  listDescendants: vi.fn(),
  reopen: vi.fn(),
  delete: vi.fn(),
  restore: vi.fn(),
};
vi.mock('./supabase', () => ({
  getTasksApi: async () => api,
  getProjectsApi: async () => ({}),
}));
vi.mock('./widgets', () => ({ refreshTaskWidgets: vi.fn() }));
vi.mock('./location-queries', () => ({ scheduleGeofenceSync: vi.fn() }));
vi.mock('./task-reminders', () => ({ scheduleTaskReminderSync: vi.fn() }));
vi.mock('./wear', () => ({ scheduleWatchSync: vi.fn() }));
vi.mock('./garden', () => ({ scheduleGardenRefresh: vi.fn() }));
const notifyAutoSync = vi.fn();
vi.mock('./auto-sync-notice', () => ({ notifyAutoSync }));

const {
  taskKeys,
  updateTask,
  bulkRescheduleTasks,
  bulkUpdateTasks,
  bulkCompleteTasks,
  bulkDeleteTasks,
} = await import('./task-queries');

const task = (id: string, over: Partial<Task> = {}) =>
  ({
    id,
    title: id,
    status: 'not_started',
    depth: 0,
    scheduled_date: '2026-12-22',
    deadline_date: null,
    completed_at: null,
    tags: [],
    ...over,
  }) as unknown as Task;

const today = () => queryClient.getQueryData<Task[]>(taskKeys.today()) ?? [];
const ids = () => today().map((t) => t.id);
/** What the refetch does to rows that no longer belong on Today. */
const refetchWithout = (...gone: string[]) =>
  queryClient.setQueryData<Task[]>(taskKeys.today(), (old) =>
    old?.filter((t) => !gone.includes(t.id))
  );

beforeEach(() => {
  queryClient.clear();
  vi.resetAllMocks();
  api.update.mockResolvedValue({ data: null, error: null });
  api.bulkUpdate.mockResolvedValue({ data: [], error: null, failedIds: [] });
  api.listDescendants.mockResolvedValue({ data: [], error: null });
  api.reopen.mockResolvedValue({ data: null, error: null });
  api.restore.mockResolvedValue({ error: null });
  queryClient.setQueryData(taskKeys.today(), [task('a'), task('b'), task('c')]);
});

describe('undoing one reschedule', () => {
  it('puts the row back where it was and sends the old date', async () => {
    const { undo } = await updateTask('b', { scheduled_date: '2026-12-23' });
    refetchWithout('b');

    const pending = undo!();
    await vi.waitFor(() => expect(ids()).toEqual(['a', 'b', 'c']));
    expect(today()[1].scheduled_date).toBe('2026-12-22');
    await pending;
    expect(api.bulkUpdate).toHaveBeenCalledWith([
      { id: 'b', input: { scheduled_date: '2026-12-22' } },
    ]);
  });

  it('puts the status back in a second write when the auto-sync moved it', async () => {
    const { undo } = await updateTask('b', { scheduled_date: '2026-12-23' });
    api.bulkUpdate.mockResolvedValueOnce({
      data: [task('b', { status: 'next' })],
      error: null,
      failedIds: [],
    });
    await undo!();
    expect(api.bulkUpdate).toHaveBeenLastCalledWith([
      { id: 'b', input: { status: 'not_started' } },
    ]);
  });

  it('takes the row out again and throws when the undo does not land', async () => {
    const { undo } = await updateTask('b', { scheduled_date: '2026-12-23' });
    refetchWithout('b');
    api.bulkUpdate.mockResolvedValueOnce({ data: [], error: new Error('no'), failedIds: ['b'] });
    await expect(undo!()).rejects.toThrow('no');
    expect(ids()).toEqual(['a', 'c']);
  });

  // One toast shows at a time. A second one for the auto-sync would replace
  // the caller's, and its Undo with it.
  it('hands the auto-sync notice to a caller that shows its own toast', async () => {
    api.update.mockResolvedValue({ data: null, error: null, autoSync: { notice: 'Moved to Next' } });
    const quiet = await updateTask('a', { scheduled_date: '2026-12-23' }, { callerShowsNotice: true });
    expect(quiet.notice).toBe('Moved to Next');
    expect(notifyAutoSync).not.toHaveBeenCalled();

    await updateTask('a', { scheduled_date: '2026-12-24' });
    expect(notifyAutoSync).toHaveBeenCalledWith('Moved to Next');
  });
});

describe('undoing a bulk action', () => {
  it('reschedules only the rows that landed back to their own dates', async () => {
    queryClient.setQueryData(taskKeys.today(), [
      task('a', { scheduled_date: '2026-12-19', deadline_date: '2026-12-20' }),
      task('b'),
      task('c'),
    ]);
    api.bulkUpdate.mockResolvedValueOnce({ data: [], error: new Error('no'), failedIds: ['c'] });
    const result = await bulkRescheduleTasks(['a', 'b', 'c'], '2026-12-23');
    expect(result).toMatchObject({ updated: 2, failed: 1 });
    expect(result.landed.map((t) => t.id)).toEqual(['a', 'b']);
    refetchWithout('a', 'b');

    await result.undo!();
    expect(ids()).toEqual(['a', 'b', 'c']);
    expect(api.bulkUpdate).toHaveBeenLastCalledWith([
      { id: 'a', input: { scheduled_date: '2026-12-19', deadline_date: '2026-12-20' } },
      { id: 'b', input: { scheduled_date: '2026-12-22' } },
    ]);
  });

  it('puts a subtask back in its own project after its parent, not beside it', async () => {
    queryClient.setQueryData(taskKeys.today(), [task('a', { project_id: 'work' })]);
    api.listDescendants.mockResolvedValue({
      data: [
        task('with-a', { parent_task_id: 'a', depth: 1, project_id: 'work' }),
        task('stray', { parent_task_id: 'a', depth: 1, project_id: 'home' }),
      ],
      error: null,
    });
    const result = await bulkUpdateTasks(['a'], { project_id: 'finance' });
    // Read before the move. Afterwards every subtask is in the new project.
    expect(api.listDescendants.mock.invocationCallOrder[0]).toBeLessThan(
      api.bulkUpdate.mock.invocationCallOrder[0]
    );
    expect(result.landed.map((t) => t.id)).toEqual(['a']);

    api.bulkUpdate.mockClear();
    await result.undo!();
    expect(api.bulkUpdate.mock.calls).toEqual([
      [[{ id: 'a', input: { project_id: 'work' } }]],
      [[{ id: 'stray', input: { project_id: 'home' } }]],
    ]);
  });

  it('reads subtasks only for a move to another project', async () => {
    await bulkUpdateTasks(['a'], { priority: 'p1' });
    expect(api.listDescendants).not.toHaveBeenCalled();
  });

  it('reopens completed tasks at the status each one had', async () => {
    queryClient.setQueryData(taskKeys.today(), [
      task('a', { status: 'in_progress' }),
      task('b', { status: 'done' }),
    ]);
    const { undo } = await bulkCompleteTasks(['a', 'b']);
    expect(ids()).toEqual([]);

    await undo!();
    expect(ids()).toContain('a');
    // `b` was done before the bulk action, so undoing it must not reopen it.
    expect(api.reopen.mock.calls).toEqual([['a', 'in_progress']]);
  });

  it('restores everything the deletes took, subtasks included', async () => {
    api.delete.mockImplementation(async (id: string) => ({
      ids: id === 'a' ? ['a', 'a-sub'] : [id],
      error: null,
    }));
    const { undo } = await bulkDeleteTasks(['a', 'b']);
    expect(ids()).toEqual(['c']);

    await undo!();
    expect(ids()).toEqual(['a', 'b', 'c']);
    expect(api.restore).toHaveBeenCalledWith(['a', 'a-sub', 'b']);
  });

  it('offers no undo when nothing landed', async () => {
    api.bulkUpdate.mockResolvedValueOnce({ data: [], error: new Error('no'), failedIds: ['a'] });
    expect((await bulkUpdateTasks(['a'], { priority: 'p1' })).undo).toBeNull();
  });
});
