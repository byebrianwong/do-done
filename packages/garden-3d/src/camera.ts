/** The size of the garden's block, as half-widths. */
export interface GardenSize {
  rx: number;
  rz: number;
}

/** How long entering or leaving zen mode takes. */
export const ZEN_MS = 1100;
/** How far the camera drifts to each side in zen mode, in radians (about 14 degrees). */
export const ZEN_DRIFT = 0.25;
/** How long one drift to the left, to the right and back takes. */
export const ZEN_DRIFT_PERIOD_MS = 90_000;

/** A wide view uses a longer lens than a tall or square one. */
export function fovFor(aspect: number): number {
  return aspect < 1.2 ? 40 : 30;
}

/**
 * How far the camera stands from the garden.
 *
 * It closes in on a small garden and pulls back as it grows. The distance also
 * has to fit the garden's width, which matters in a tall, narrow panel where
 * the horizontal field of view is much smaller than the vertical one.
 *
 * The small views (panel, strip, widget) crop the block's sides so the plants
 * are big enough to see. Zen mode has the room, so it fits the whole block at
 * every window shape. With the small views' numbers a 1280x900 window cut off
 * both sides.
 */
export function gardenDistance({ rx, rz }: GardenSize, aspect: number, zen: boolean): number {
  const vfov = (fovFor(aspect) * Math.PI) / 180;
  const halfWidth = Math.tan(vfov / 2) * aspect;
  // A tall screen needs more room: the near edge of the block is closer to
  // the camera than its middle, so it is wider on screen than rx suggests.
  const fit = zen ? 1.2 : aspect < 0.7 ? 1.05 : 0.82;
  const depth = zen ? 3.6 : 3.3;
  return Math.max(rx * 2.4 + 2.5, rz * depth + 2.5, (rx * fit) / halfWidth);
}

/** The camera's drift, in radians, after this much time in zen mode. Starts at 0. */
export function driftAngle(ms: number): number {
  return ZEN_DRIFT * Math.sin((ms / ZEN_DRIFT_PERIOD_MS) * Math.PI * 2);
}

/** Slow at both ends, for the move in and out of zen mode. */
export function ease(k: number): number {
  return k * k * (3 - 2 * k);
}
