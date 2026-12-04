/**
 * Mobile's half of the everyday animations: a sheet or popover opening, a chip
 * taking a value, a count changing, a new task landing.
 *
 * The curve and timings are `@do-done/shared`'s `happy-motion.ts`, so the
 * phone overshoots by the same amount as the web app. This file holds what is
 * mobile-only, as pure worklets the node suite can check. The hooks that use
 * them are in `lib/use-happy-pop.ts`, because Reanimated cannot load under
 * vitest.
 */

/**
 * How far a bottom sheet rises past its resting place before it settles.
 *
 * A fixed distance, not a share of the sheet's height. A spring released
 * from the bottom of the screen overshoots in proportion to its travel, which
 * on a tall sheet would be a 30px bounce. Eight points reads as the sheet
 * settling, on a short menu and a tall one alike.
 */
export const SHEET_OVERSHOOT_PX = 8;

/**
 * Opacity of the strip drawn behind a bottom sheet's lower edge.
 *
 * A sheet that rises past its resting place lifts its bottom edge off the
 * screen's, and the backdrop would show through the gap. The strip fills it,
 * in the sheet's own colour, but only while the sheet is above rest. On the
 * way in and out it would otherwise sit on the bottom of the screen before
 * the sheet arrived.
 */
export function skirtOpacity(translateY: number): number {
  'worklet';
  return translateY < 0 ? 1 : 0;
}

/**
 * Which pop a value change plays, and whether it plays at all.
 *
 * - `pick` plays when a chip takes a value or changes it, never when it is
 *   cleared. Clearing is the chip going quiet, not something arriving.
 * - `count` plays on any change after the first value.
 *
 * Pure so the node suite covers it. The first render never pops, so a screen
 * mounting animates nothing.
 */
export type PopKind = 'pick' | 'count';

export function shouldPop(kind: PopKind, previous: unknown, next: unknown): boolean {
  if (Object.is(previous, next)) return false;
  if (kind === 'pick') return next != null && next !== false && next !== '';
  return true;
}
