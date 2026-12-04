import { describe, expect, it } from 'vitest';
import { SHEET_OVERSHOOT_PX, shouldPop, skirtOpacity } from './happy-motion';

describe('shouldPop', () => {
  it('never pops on the first render', () => {
    // The hook seeds `previous` with the first value, so this is the call it
    // makes on mount.
    expect(shouldPop('pick', 'Fri', 'Fri')).toBe(false);
    expect(shouldPop('count', 3, 3)).toBe(false);
  });

  it('pops a chip that takes a value or changes it', () => {
    expect(shouldPop('pick', null, 'Fri')).toBe(true);
    expect(shouldPop('pick', 'Fri', 'Sat')).toBe(true);
  });

  it('does not pop a chip that is cleared', () => {
    expect(shouldPop('pick', 'Fri', null)).toBe(false);
  });

  it('bumps a count up or down', () => {
    expect(shouldPop('count', 3, 4)).toBe(true);
    expect(shouldPop('count', 4, 3)).toBe(true);
    expect(shouldPop('count', '9', '10')).toBe(true);
  });
});

describe('the sheet overshoot', () => {
  it('fills the gap only while the sheet is above rest', () => {
    expect(skirtOpacity(-SHEET_OVERSHOOT_PX)).toBe(1);
    expect(skirtOpacity(0)).toBe(0);
    // Rising from below and leaving: the strip must not sit on the bottom
    // of the screen ahead of the sheet.
    expect(skirtOpacity(240)).toBe(0);
  });

  it('stays small enough to read as settling, not bouncing', () => {
    expect(SHEET_OVERSHOOT_PX).toBeGreaterThan(0);
    expect(SHEET_OVERSHOOT_PX).toBeLessThanOrEqual(12);
  });
});
