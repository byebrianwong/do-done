/**
 * The rules of the row swipe, for `components/SwipeRow.tsx`.
 *
 * Pure worklets, so the gesture can run them on the UI thread and the node
 * suite can test them.
 */

/** How the finger's travel maps to the row's. Two to one, so a swipe has weight. */
export const SWIPE_FRICTION = 2;
/** How far the row has to travel to the right before letting go completes it. */
export const COMPLETE_THRESHOLD = 72;
/** And to the left before letting go leaves the buttons open. */
export const ACTIONS_THRESHOLD = 40;
/** How much of the release velocity counts as travel, so a short flick works. */
const FLICK = 0.05;

/**
 * Where the row sits for a finger that has moved `translationX` since it
 * started from `start`. It stops at each panel's edge: past it there is only
 * the list's background.
 */
export function dragPosition(
  start: number,
  translationX: number,
  leftWidth: number,
  rightWidth: number
): number {
  'worklet';
  const x = start + translationX / SWIPE_FRICTION;
  return Math.max(-rightWidth, Math.min(leftWidth, x));
}

/**
 * What letting go does.
 *
 * - `complete`: swiped **right** far enough. The row goes home and fires.
 * - `open`: swiped **left** far enough, so Today / Tomorrow / Delete stay open
 *   and wait to be tapped.
 * - `close`: neither, or a row that was open and has been pushed back.
 *
 * Getting the two directions the wrong way round has no symptom a type-checker
 * can see: the row does the wrong thing on one gesture and nothing on the
 * other. It shipped that way once.
 */
export type SwipeRelease = 'complete' | 'open' | 'close';

export function swipeRelease(
  wasOpen: boolean,
  translationX: number,
  velocityX: number
): SwipeRelease {
  'worklet';
  const travel = (translationX + FLICK * velocityX) / SWIPE_FRICTION;
  if (wasOpen) return travel < ACTIONS_THRESHOLD ? 'open' : 'close';
  if (travel > COMPLETE_THRESHOLD) return 'complete';
  if (travel < -ACTIONS_THRESHOLD) return 'open';
  return 'close';
}

/**
 * The spring the row travels home on.
 *
 * Deliberately **under**damped (ζ ≈ 0.81): the row leaves the
 * finger, decelerates into its resting place, and settles. The overshoot that
 * buys is ~1.4% — a pixel and a bit at the widths this row swipes to — which is
 * the point. Past the row's own edge there is nothing but the list's
 * background, so a bounce big enough to *see* would read as a gap opening up
 * beside the row rather than as weight. What carries the physics is the curve,
 * not the rebound.
 *
 * `overshootClamping` has to be off for that: it halts the spring the instant it
 * crosses the target, which clips exactly the part of the curve this exists to
 * show.
 */
export const SWIPE_RETURN_SPRING = {
  mass: 1,
  stiffness: 260,
  damping: 26,
  overshootClamping: false,
  // Trim the invisible tail. The default (6e-9) keeps the animation nominally
  // running long after the row has stopped moving, and the panel behind it stays
  // mounted until it ends. On a completed row it then showed through as a green
  // block while the row faded out. This is a share of the spring's starting
  // energy, and energy goes with distance squared, so 1e-4 ends it within 1% of
  // the travel: under a pixel for the 96px panel.
  energyThreshold: 1e-4,
};

/**
 * How long the completion waits after a swipe releases, so the row is home
 * before it is ticked off.
 *
 * The two used to happen at once: the check sprang, the halo rang out and the
 * strike-through drew themselves while the row was still 90px to the right and
 * travelling. The gesture had no sequence — the tick was already over by the
 * time the eye followed the row back, so the return read as a snap rather than
 * as the row being handed back.
 *
 * Matched to {@link SWIPE_RETURN_SPRING}: its envelope (`e^-ζω₀t`, ζω₀ ≈ 13/s)
 * is down to ~3% here, which is the frame the row visibly lands on. Later would
 * be a stall on the most repeated gesture in the app; earlier and the check is
 * back to competing with the travel. `swipe-actions.test.ts` derives it from
 * the spring rather than trusting the number.
 *
 * It is a delay in front of the completion, not an extension of it: everything
 * downstream — the 680ms exit envelope, the hold the write waits out, the undo
 * window — is untouched.
 */
export const SWIPE_RETURN_MS = 260;
