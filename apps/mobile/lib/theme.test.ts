import { describe, expect, it } from 'vitest';

import {
  DARK_COLORS,
  LIGHT_COLORS,
  contrast,
  liftColor,
  type AppColors,
} from './theme';

/**
 * The contrast bars CLAUDE.md measures, held in both schemes.
 *
 * 4.5:1 is the WCAG AA bar for body text. A few light pairs sit just under it
 * and are listed with the ratio they had before dark mode existed, so this file
 * pins them rather than pretending they pass.
 */
const BOTH: AppColors[] = [LIGHT_COLORS, DARK_COLORS];

describe('text on the grounds it is drawn on', () => {
  for (const c of BOTH) {
    describe(c.scheme, () => {
      it('primary and secondary text clear 7:1 on every ground', () => {
        for (const ground of [c.background, c.surface, c.surfaceRaised, c.surfaceMuted]) {
          expect(contrast(c.text, ground)).toBeGreaterThanOrEqual(7);
          expect(contrast(c.textSecondary, ground)).toBeGreaterThanOrEqual(7);
        }
      });

      it('muted text clears 4.5:1 on a surface', () => {
        expect(contrast(c.textMuted, c.surface)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(c.textMuted, c.surfaceRaised)).toBeGreaterThanOrEqual(4.5);
      });

      it('tertiary text clears 4.5:1 on a fill, which muted text does not have to', () => {
        expect(contrast(c.textTertiary, c.fill)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(c.textTertiary, c.fillStrong)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(c.textTertiary, c.background)).toBeGreaterThanOrEqual(4.5);
      });

      it('accent and state text on their soft fills clear 4.5:1', () => {
        expect(contrast(c.accentText, c.accentSoft)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(c.dangerStrong, c.dangerSoft)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(c.warningStrong, c.warningSoft)).toBeGreaterThanOrEqual(4.5);
      });

      it('state text clears 4.5:1 on a surface', () => {
        expect(contrast(c.danger, c.surface)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(c.warning, c.surface)).toBeGreaterThanOrEqual(4.5);
      });

      it('white on a destructive or done fill clears 4.5:1', () => {
        expect(contrast(c.onAccent, c.dangerFill)).toBeGreaterThanOrEqual(4.5);
        // green-600 is 3.3:1 under white. It carries an icon, not text.
        expect(contrast(c.onAccent, c.successFill)).toBeGreaterThanOrEqual(3);
      });
    });
  }

  it('dark muted text also clears 4.5:1 on the screen and on a fill', () => {
    // In light, gray-500 on gray-100 is 4.39:1, which is why section headers
    // there use gray-600. Dark has the room, so it holds the bar everywhere.
    expect(contrast(DARK_COLORS.textMuted, DARK_COLORS.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(DARK_COLORS.textMuted, DARK_COLORS.fill)).toBeGreaterThanOrEqual(4.5);
  });

  it('accent text clears 4.5:1 on the dark surface', () => {
    expect(contrast(DARK_COLORS.accent, DARK_COLORS.surface)).toBeGreaterThanOrEqual(4.5);
  });

  it('pins the light accent pairs that sit just under 4.5:1', () => {
    // indigo-500 under white, and on white. Both were the app's ratios before
    // dark mode, and dark keeps the same fill for the same reason.
    expect(contrast(LIGHT_COLORS.onAccent, LIGHT_COLORS.accentFill)).toBeCloseTo(4.47, 1);
    expect(contrast(LIGHT_COLORS.accent, LIGHT_COLORS.surface)).toBeCloseTo(4.47, 1);
    expect(contrast(DARK_COLORS.onAccent, DARK_COLORS.accentFill)).toBeCloseTo(4.47, 1);
  });
});

describe('liftColor', () => {
  it('leaves a colour alone in light', () => {
    expect(liftColor('#22c55e', 'light')).toBe('#22c55e');
  });

  it('mixes toward white in dark, keeping the hue', () => {
    const lifted = liftColor('#3b82f6', 'dark');
    expect(lifted).not.toBe('#3b82f6');
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(lifted.slice(i, i + 2), 16));
    // Blue is still the largest channel and red the smallest.
    expect(b).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(r);
  });

  it('lifts a dark project colour enough to show on the dark surface', () => {
    // The darkest swatch in PROJECT_COLOR_OPTIONS is a near-black neutral.
    const raw = contrast('#334155', DARK_COLORS.surface);
    const lifted = contrast(liftColor('#334155', 'dark'), DARK_COLORS.surface);
    expect(lifted).toBeGreaterThan(raw);
  });

  it('returns anything that is not #rrggbb unchanged', () => {
    expect(liftColor('rgba(0,0,0,0.5)', 'dark')).toBe('rgba(0,0,0,0.5)');
    expect(liftColor('red', 'dark')).toBe('red');
  });
});
