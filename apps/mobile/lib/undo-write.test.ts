import { describe, expect, it } from 'vitest';
import type { Task } from '@do-done/shared';

import { bulkMessage, fieldsBefore, statusRepairs, undoWaves } from './undo-write';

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
