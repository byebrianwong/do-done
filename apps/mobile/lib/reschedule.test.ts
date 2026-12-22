import { describe, expect, it } from 'vitest';

import { dayPhrase, rescheduleInput } from './reschedule';

describe('rescheduleInput', () => {
  it('moves a deadline that would be left in the past, so the task stops being overdue', () => {
    expect(rescheduleInput({ deadline_date: '2026-12-20' }, '2026-12-22')).toEqual({
      scheduled_date: '2026-12-22',
      deadline_date: '2026-12-22',
    });
  });

  it('leaves a later deadline, or none, alone', () => {
    const only = { scheduled_date: '2026-12-22' };
    expect(rescheduleInput({ deadline_date: '2026-12-24' }, '2026-12-22')).toEqual(only);
    expect(rescheduleInput({ deadline_date: null }, '2026-12-22')).toEqual(only);
    expect(rescheduleInput(undefined, '2026-12-22')).toEqual(only);
  });
});

describe('dayPhrase', () => {
  const now = new Date(2026, 11, 22, 9);
  it('reads as the end of a sentence', () => {
    expect(dayPhrase('2026-12-22', now)).toBe('today');
    expect(dayPhrase('2026-12-23', now)).toBe('tomorrow');
    expect(dayPhrase('2026-12-29', now)).toBe('Dec 29');
  });
});
