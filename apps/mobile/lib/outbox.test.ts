import { describe, it, expect } from 'vitest';
import type { Task } from '@do-done/shared';
import {
  addEntry,
  entryTaskId,
  newClientId,
  overlayOutbox,
  provisionalTask,
  replayVerdict,
  scopeIncludes,
  type OutboxEntry,
  type OutboxOp,
} from './outbox';

const USER = '00000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-12-05T10:00:00.000Z');

function entry(op: OutboxOp, key = newClientId(), userId = USER): OutboxEntry {
  return { key, userId, queuedAt: NOW.toISOString(), op };
}

function createOp(title: string, extra: Partial<Task> = {}): OutboxOp {
  const input = { id: newClientId(), title };
  return { kind: 'create', input, task: { ...provisionalTask(input, USER, { now: NOW }), ...extra } };
}

function row(id: string, extra: Partial<Task> = {}): Task {
  return { ...provisionalTask({ id, title: id }, USER, { now: NOW }), ...extra };
}

describe('addEntry', () => {
  it('appends creates in order', () => {
    const a = entry(createOp('a'));
    const b = entry(createOp('b'));
    expect(addEntry(addEntry([], a), b).map((e) => e.key)).toEqual([a.key, b.key]);
  });

  it('keeps only the last completion of a task', () => {
    const done = entry({ kind: 'complete', taskId: 't1', complete: true });
    const other = entry({ kind: 'complete', taskId: 't2', complete: true });
    const undo = entry({ kind: 'complete', taskId: 't1', complete: false });
    const queue = [done, other].reduce(addEntry, [] as OutboxEntry[]);
    expect(addEntry(queue, undo).map((e) => e.key)).toEqual([other.key, undo.key]);
  });

  it('keeps a create ahead of a completion of the same task', () => {
    const create = entry(createOp('a'));
    const id = (create.op as Extract<OutboxOp, { kind: 'create' }>).input.id;
    const done = entry({ kind: 'complete', taskId: id, complete: true });
    expect(addEntry([create], done).map((e) => e.key)).toEqual([create.key, done.key]);
  });
});

describe('replayVerdict', () => {
  it('is done with no error', () => {
    expect(replayVerdict('create', null)).toBe('done');
  });

  it('retries a failed fetch, a thrown call and a gateway error page', () => {
    expect(replayVerdict('complete', { code: '', message: 'Network request failed' })).toBe('retry');
    expect(replayVerdict('complete', new Error('aborted'))).toBe('retry');
    expect(replayVerdict('create', { message: '<html>502 Bad Gateway</html>' })).toBe('retry');
  });

  it('retries what the database says is temporary', () => {
    for (const code of ['PGRST301', 'PGRST303', 'PGRST002', '57014', '53300', '40001', '08006']) {
      expect(replayVerdict('complete', { code })).toBe('retry');
    }
  });

  it('treats a duplicate create as already sent', () => {
    expect(replayVerdict('create', { code: '23505' })).toBe('done');
    expect(replayVerdict('complete', { code: '23505' })).toBe('reject');
  });

  it('rejects what the database refused', () => {
    expect(replayVerdict('create', { code: '23503' })).toBe('reject');
    expect(replayVerdict('complete', { code: 'PGRST116' })).toBe('reject');
    expect(replayVerdict('complete', { code: '42501' })).toBe('reject');
  });
});

describe('scopeIncludes', () => {
  const datedThrough = '2026-12-06';
  it('matches what each list query returns', () => {
    const t = row('a', { status: 'inbox', project_id: 'p1', scheduled_date: '2026-12-05' });
    expect(scopeIncludes({ kind: 'inbox' }, t)).toBe(true);
    expect(scopeIncludes({ kind: 'project', projectId: 'p1' }, t)).toBe(true);
    expect(scopeIncludes({ kind: 'project', projectId: 'p2' }, t)).toBe(false);
    expect(scopeIncludes({ kind: 'everything' }, t)).toBe(true);
    expect(scopeIncludes({ kind: 'today', datedThrough }, t)).toBe(true);
    expect(scopeIncludes({ kind: 'completed' }, t)).toBe(false);
  });

  it('keeps undated and later tasks out of Today', () => {
    expect(scopeIncludes({ kind: 'today', datedThrough }, row('a'))).toBe(false);
    expect(
      scopeIncludes({ kind: 'today', datedThrough }, row('b', { scheduled_date: '2026-12-09' }))
    ).toBe(false);
    expect(
      scopeIncludes({ kind: 'today', datedThrough }, row('c', { deadline_date: '2026-12-01' }))
    ).toBe(true);
  });

  it('puts a dated task on its own day only', () => {
    const t = row('a', { scheduled_date: '2026-12-05' });
    expect(scopeIncludes({ kind: 'day', day: '2026-12-05' }, t)).toBe(true);
    expect(scopeIncludes({ kind: 'day', day: '2026-12-06' }, t)).toBe(false);
  });

  it('never shows a shopping-list item among the tasks', () => {
    const item = provisionalTask({ id: 'm', title: 'Milk', project_id: 'l1' }, USER, {
      isListItem: true,
    });
    expect(scopeIncludes({ kind: 'inbox' }, item)).toBe(false);
    expect(scopeIncludes({ kind: 'everything' }, item)).toBe(false);
  });
});

describe('overlayOutbox', () => {
  it('returns the same array when nothing applies', () => {
    const rows = [row('a')];
    expect(overlayOutbox(rows, { kind: 'inbox' }, [], USER)).toBe(rows);
    const elsewhere = entry(createOp('x', { project_id: 'p9', status: 'not_started' }));
    expect(overlayOutbox(rows, { kind: 'inbox' }, [elsewhere], USER)).toBe(rows);
  });

  it('adds queued creates first, newest first, once', () => {
    const first = entry(createOp('first'));
    const second = entry(createOp('second'));
    const rows = [row('server')];
    const out = overlayOutbox(rows, { kind: 'inbox' }, [first, second], USER);
    expect(out.map((t) => t.title)).toEqual(['second', 'first', 'server']);
    expect(overlayOutbox(out, { kind: 'inbox' }, [first, second], USER)).toBe(out);
  });

  it('shows a task added and ticked off offline only where finished tasks go', () => {
    const create = entry(createOp('new'));
    const id = entryTaskId(create);
    const queue = [create, entry({ kind: 'complete', taskId: id, complete: true })];
    expect(overlayOutbox([], { kind: 'inbox' }, queue, USER)).toEqual([]);
    expect(overlayOutbox([], { kind: 'completed' }, queue, USER)).toMatchObject([
      { id, status: 'done' },
    ]);
  });

  it('drops a completed task from Inbox and Today, and marks it done elsewhere', () => {
    const rows = [row('a', { status: 'inbox', scheduled_date: '2026-12-05' }), row('b')];
    const done = [entry({ kind: 'complete', taskId: 'a', complete: true })];
    expect(overlayOutbox(rows, { kind: 'inbox' }, done, USER).map((t) => t.id)).toEqual(['b']);
    expect(
      overlayOutbox(rows, { kind: 'today', datedThrough: '2026-12-06' }, done, USER).map((t) => t.id)
    ).toEqual(['b']);
    const all = overlayOutbox(rows, { kind: 'everything' }, done, USER);
    expect(all.find((t) => t.id === 'a')).toMatchObject({
      status: 'done',
      completed_at: NOW.toISOString(),
    });
  });

  it('drops a reopened task from Completed and reopens it elsewhere', () => {
    const rows = [row('a', { status: 'done', completed_at: NOW.toISOString() })];
    const reopen = [entry({ kind: 'complete', taskId: 'a', complete: false, restoreStatus: 'next' })];
    expect(overlayOutbox(rows, { kind: 'completed' }, reopen, USER)).toEqual([]);
    expect(overlayOutbox(rows, { kind: 'everything' }, reopen, USER)[0]).toMatchObject({
      status: 'next',
      completed_at: null,
    });
  });

  it('completes a task that was itself created offline', () => {
    const create = entry(createOp('a'));
    const id = (create.op as Extract<OutboxOp, { kind: 'create' }>).input.id;
    const done = entry({ kind: 'complete', taskId: id, complete: true });
    expect(overlayOutbox([], { kind: 'inbox' }, [create, done], USER)).toEqual([]);
    expect(overlayOutbox([], { kind: 'everything' }, [create, done], USER)[0].status).toBe('done');
  });

  it('keeps a shopping item ticked through a refetch', () => {
    const done = [entry({ kind: 'complete', taskId: 'milk', complete: true })];
    expect(overlayOutbox([row('milk')], { kind: 'other' }, done, USER)[0].status).toBe('done');
  });

  it("leaves out another account's writes", () => {
    const theirs = entry(createOp('theirs'), undefined, 'someone-else');
    expect(overlayOutbox([], { kind: 'inbox' }, [theirs], USER)).toEqual([]);
  });
});

describe('provisionalTask', () => {
  it('fills the defaults the table would', () => {
    const t = provisionalTask({ id: 'x', title: 'Buy milk', scheduled_date: '2026-12-05' }, USER, { now: NOW });
    expect(t).toMatchObject({
      id: 'x',
      user_id: USER,
      status: 'inbox',
      priority: 'p4',
      project_id: null,
      tags: [],
      depth: 0,
      completed_at: null,
      created_at: NOW.toISOString(),
    });
  });

  it('sorts a newer task ahead of an older one', () => {
    const older = provisionalTask({ id: 'a', title: 'a' }, USER, { now: NOW });
    const newer = provisionalTask({ id: 'b', title: 'b' }, USER, { now: new Date(NOW.getTime() + 1000) });
    expect(newer.sort_order).toBeLessThan(older.sort_order);
  });
});

describe('newClientId', () => {
  it('makes distinct v4 uuids', () => {
    const ids = new Set(Array.from({ length: 200 }, newClientId));
    expect(ids.size).toBe(200);
    for (const id of ids) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
  });
});
