import { describe, it, expect, vi } from 'vitest';
import type { TasksApi } from '@do-done/api-client';

vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));

const { guardTasksApi, NOT_SYNCED_MESSAGE } = await import('./guard-tasks-api');

/** Like the real one, `complete` goes through `update` on the same object. */
class FakeApi {
  calls: string[] = [];
  async update(id: string) {
    this.calls.push(`update ${id}`);
    return { data: null, error: null };
  }
  async complete(id: string) {
    return this.update(id);
  }
  async delete(id: string) {
    this.calls.push(`delete ${id}`);
    return { ids: [id], error: null };
  }
  async bulkUpdate(updates: { id: string }[]) {
    this.calls.push(`bulk ${updates.map((u) => u.id).join()}`);
    return { data: [], failedIds: [], error: null };
  }
}

function setup(sent: boolean) {
  const fake = new FakeApi();
  const sendFirst = vi.fn(async () => sent);
  const api = guardTasksApi(fake as unknown as TasksApi, { sendFirst });
  return { fake, sendFirst, api };
}

describe('guardTasksApi', () => {
  it('sends what is queued for the task, then writes', async () => {
    const { fake, sendFirst, api } = setup(true);
    await api.update('a', {});
    await api.delete('b');
    await api.bulkUpdate([{ id: 'c', input: {} }, { id: 'd', input: {} }]);
    expect(sendFirst.mock.calls).toEqual([[['a']], [['b']], [['c', 'd']]]);
    expect(fake.calls).toEqual(['update a', 'delete b', 'bulk c,d']);
  });

  it('fails the write when the queue could not be sent', async () => {
    const { fake, api } = setup(false);
    await expect(api.delete('a')).rejects.toThrow(NOT_SYNCED_MESSAGE);
    expect(fake.calls).toEqual([]);
  });

  it('does not guard the calls the replay makes, or it would wait for itself', async () => {
    const { fake, sendFirst, api } = setup(false);
    await api.complete('a');
    expect(sendFirst).not.toHaveBeenCalled();
    expect(fake.calls).toEqual(['update a']);
  });
});
