import { describe, expect, it } from 'vitest';
import type { Task } from '@do-done/shared';

import {
  bulkMessage,
  fieldsBefore,
  statusRepairs,
  strayedSubtasks,
  undoWaves,
} from './undo-write';

const task = (id: string, over: Partial<Task> = {}) =>
  ({ id, title: id, status: 'not_started', depth: 0, project_id: null, ...over }) as Task;

describe('fieldsBefore', () => {
  it('gives back only the fields the edit wrote, at their old values', () => {
    expect(
      fieldsBefore({
        before: task('a', { scheduled_date: '2026-12-19', priority: 'p2' }),
        written: { scheduled_date: '2026-12-23', deadline_date: '2026-12-23' },
      })
    ).toEqual({ scheduled_date: '2026-12-19', deadline_date: null });
  });
});

describe('strayedSubtasks', () => {
  const written = { project_id: 'new' };
  const parent = task('parent', { project_id: 'work' });
  const child = (id: string, project_id: string | null, over: Partial<Task> = {}) =>
    task(id, { project_id, depth: 1, parent_task_id: 'parent', ...over });

  it('finds the subtask that was filed away from its parent', () => {
    const changes = [{ before: parent, written }];
    const found = strayedSubtasks(changes, [child('same', 'work'), child('other', 'home')]);
    expect(found.map(fieldsBefore)).toEqual([{ project_id: 'home' }]);
    expect(found[0].before.id).toBe('other');
  });

  it('compares a sub-subtask with its own parent, which goes back first', () => {
    const changes = [{ before: parent, written }];
    const grand = (id: string, project_id: string) =>
      task(id, { project_id, depth: 2, parent_task_id: 'other' });
    const found = strayedSubtasks(changes, [
      grand('with-its-parent', 'home'),
      grand('on-its-own', 'work'),
      child('other', 'home'),
    ]);
    expect(found.map((c) => c.before.id)).toEqual(['other', 'on-its-own']);
  });

  it('leaves out a subtask that was selected too, and one whose parent did not move', () => {
    const picked = child('picked', 'home');
    const changes = [{ before: parent, written }, { before: picked, written }];
    const elsewhere = child('elsewhere', 'home', { parent_task_id: 'failed' });
    expect(strayedSubtasks(changes, [picked, elsewhere])).toEqual([]);
  });
});

describe('undoWaves', () => {
  it('sends parents before their subtasks when the edit moved projects', () => {
    const written = { project_id: 'new' };
    const child = { before: task('child', { depth: 1 }), written };
    const parent = { before: task('parent'), written };
    expect(undoWaves([child, parent])).toEqual([[parent], [child]]);
  });

  it('sends any other edit at once', () => {
    const written = { priority: 'p1' as const };
    const changes = [
      { before: task('child', { depth: 1 }), written },
      { before: task('parent'), written },
    ];
    expect(undoWaves(changes)).toEqual([changes]);
  });
});

describe('statusRepairs', () => {
  it('finds the tasks the auto-sync left in a different status', () => {
    const changes = ['a', 'b'].map((id) => ({ before: task(id), written: {} }));
    expect(statusRepairs(changes, [task('a', { status: 'next' }), task('b')])).toEqual([
      { id: 'a', input: { status: 'not_started' } },
    ]);
  });
});

describe('bulkMessage', () => {
  it('names one task and counts more', () => {
    expect(bulkMessage('Completed', ['Pay rent'])).toBe('Completed “Pay rent”');
    expect(bulkMessage('Scheduled', ['a', 'b'], 'for tomorrow')).toBe(
      'Scheduled 2 tasks for tomorrow'
    );
  });
});
