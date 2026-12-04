/**
 * Motion for everyday moments: a menu opening, a chip taking a value, a new
 * task landing, a count changing.
 *
 * These used to arrive with no motion or a plain ease-out fade. That was
 * correct but flat: nothing told the user an action had landed except the end
 * state. Each one now settles with a small overshoot, about 5% past its
 * resting value, and then comes back.
 *
 * The overshoot is kept small on purpose. These moments happen dozens of times
 * a session, so a big bounce would get in the way the same way an every-tick
 * spark burst would (see `spark.ts`). Five percent reads as lively and still
 * finishes in under 350ms.
 *
 * Web and mobile share nothing else here, so these constants are the only
 * thing keeping the two from drifting. Web reads them through CSS custom
 * properties in `globals.css`, which `happy-motion-css.test.ts` checks against
 * this file. Mobile reads them directly.
 *
 * Reduce Motion on either platform skips these animations and shows the end
 * state at once.
 */

/** Control points of the gentle overshoot curve, as CSS `cubic-bezier` takes them. */
export const HAPPY_EASE = [0.34, 1.4, 0.64, 1] as const;

/** The same curve as a CSS value. */
export const HAPPY_EASE_CSS = `cubic-bezier(${HAPPY_EASE.join(", ")})`;

/**
 * The spring mobile uses for the same moments.
 *
 * Damping ratio about 0.69, which overshoots about 5%, matching the CSS curve.
 * It settles in roughly 330ms. Compare `TAB_PRESS_SPRING` (ζ ≈ 0.54, 13%),
 * which is deliberately louder because it confirms a navigation.
 */
export const HAPPY_SPRING = {
  damping: 24,
  stiffness: 300,
  mass: 1,
} as const;

/** A menu, popover or sheet opening: duration of the scale-and-fade in. */
export const POP_IN_MS = 220;

/** The scale a menu starts from. Close to 1, so it grows rather than zooms. */
export const POP_IN_FROM_SCALE = 0.94;

/** A chip that just took a value: the whole dip-and-spring. */
export const PICK_POP_MS = 320;

/** How far the chip dips first, like a button being pressed. */
export const PICK_POP_DIP_SCALE = 0.92;

/** How far past its size it then pops, before it settles. */
export const PICK_POP_PEAK_SCALE = 1.06;

/** How long the dip takes on mobile. */
export const PICK_POP_DIP_MS = 80;

/** How long the rise to the peak takes on mobile, before the spring settles it. */
export const PICK_POP_RISE_MS = 110;

/** A count that changed: the whole bump. */
export const COUNT_BUMP_MS = 340;

/** How far a changed count grows before it settles. */
export const COUNT_BUMP_SCALE = 1.18;

/** How long the grow takes on mobile, before the spring brings it back. */
export const COUNT_BUMP_RISE_MS = 110;

/**
 * A new task's ring: the pop it does as the row opens.
 *
 * The row's height still opens without overshoot, because a height that
 * overshot would push the rows below it down and back. The ring is the part
 * that bounces, since it moves nothing else.
 */
export const ARRIVE_RING_POP_MS = 360;

/** The ring's starting scale on arrival. */
export const ARRIVE_RING_FROM_SCALE = 0.5;

/** How long the arriving ring waits, so it pops as the row is mostly open. */
export const ARRIVE_RING_DELAY_MS = 120;

/**
 * The highest value a CSS cubic-bezier easing reaches, for a curve that ends
 * at 1. Exported so tests can check the overshoot in the units it is
 * specified in.
 */
export function bezierPeak(points: readonly [number, number, number, number]): number {
  const [, y1, , y2] = points;
  let peak = 0;
  // y(t) for a cubic Bézier from (0,0) to (1,1). The peak in y does not depend
  // on the x control points, so sampling t is enough.
  for (let i = 0; i <= 1000; i += 1) {
    const t = i / 1000;
    const y =
      3 * (1 - t) ** 2 * t * y1 + 3 * (1 - t) * t ** 2 * y2 + t ** 3;
    if (y > peak) peak = y;
  }
  return peak;
}

/** Damping ratio of a mass-spring-damper. Below 1 it overshoots. */
export function springDampingRatio(spring: {
  damping: number;
  stiffness: number;
  mass: number;
}): number {
  return spring.damping / (2 * Math.sqrt(spring.stiffness * spring.mass));
}

/**
 * Fraction past the target an underdamped spring travels, released from rest.
 * Zero for a spring that is critically damped or more.
 */
export function springOvershoot(spring: {
  damping: number;
  stiffness: number;
  mass: number;
}): number {
  const zeta = springDampingRatio(spring);
  if (zeta >= 1) return 0;
  return Math.exp((-Math.PI * zeta) / Math.sqrt(1 - zeta * zeta));
}
