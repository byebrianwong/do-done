import { describe, expect, it } from 'vitest';

import { ringLabel, rowActions, rowLabel } from './row-label';

const row = { title: 'Pay rent', completed: false, gutter: null, subline: '', estimate: '' } as const;

describe('rowLabel', () => {
  it('says in words what the row says in colour', () => {
    expect(rowLabel({ ...row, gutter: 'overdue', subline: '3 days ago · Home' })).toBe(
      'Pay rent, overdue, 3 days ago, Home'
    );
    expect(rowLabel({ ...row, gutter: 'p1', estimate: '30m' })).toBe(
      'Pay rent, Urgent priority, estimate 30m'
    );
  });

  it('says a finished task is finished, and nothing when there is nothing to add', () => {
    expect(rowLabel({ ...row, completed: true })).toBe('Pay rent, completed');
    expect(rowLabel(row)).toBe('Pay rent');
  });
});

it('names the ring for what a tap on it does', () => {
  expect(ringLabel('Pay rent', false)).toBe('Complete Pay rent');
  expect(ringLabel('Pay rent', true)).toBe('Select Pay rent');
});

it('offers a finished task no reschedule', () => {
  expect(rowActions(false).map((a) => a.name)).toEqual(['toggle', 'today', 'tomorrow', 'delete']);
  expect(rowActions(true).map((a) => a.label)).toEqual(['Reopen', 'Delete']);
});
