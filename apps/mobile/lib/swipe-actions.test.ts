import { describe, it, expect } from "vitest";
import { TASK_COMPLETE_EXIT_MS, TASK_COMPLETE_HOLD_MS, UNDO_TOAST_TTL_MS } from "@do-done/shared";
import {
  SWIPE_RETURN_MS,
  SWIPE_RETURN_SPRING,
  dragPosition,
  swipeRelease,
} from "./swipe-actions";

/**
 * The direction shipped backwards once: a left swipe, the gesture that opens
 * Delete, completed the task instead.
 */
describe("swipeRelease", () => {
  it("completes on a swipe to the right", () => {
    expect(swipeRelease(false, 150, 0)).toBe("complete");
  });

  it("opens the buttons on a swipe to the left, and fires nothing", () => {
    expect(swipeRelease(false, -90, 0)).toBe("open");
  });

  it("goes home when the swipe was short", () => {
    expect(swipeRelease(false, 100, 0)).toBe("close");
    expect(swipeRelease(false, -60, 0)).toBe("close");
  });

  it("counts a short fast flick", () => {
    expect(swipeRelease(false, 60, 2000)).toBe("complete");
    expect(swipeRelease(false, -40, -1200)).toBe("open");
  });

  it("never completes a row that was open, only closes it", () => {
    expect(swipeRelease(true, 400, 3000)).toBe("close");
  });

  it("keeps an open row open after a nudge", () => {
    expect(swipeRelease(true, 20, 0)).toBe("open");
    expect(swipeRelease(true, -50, 0)).toBe("open");
  });
});

describe("dragPosition", () => {
  it("moves half as far as the finger", () => {
    expect(dragPosition(0, 100, 96, 252)).toBe(50);
  });

  it("stops at the edge of each panel", () => {
    expect(dragPosition(0, 900, 96, 252)).toBe(96);
    expect(dragPosition(0, -900, 96, 252)).toBe(-252);
  });

  it("starts from where the row was, open or still moving", () => {
    expect(dragPosition(-252, 100, 96, 252)).toBe(-202);
  });
});

/**
 * The row's journey home, asserted as relationships rather than as numbers —
 * the same rule `completion-motion.test.ts` follows. Nothing here can be
 * checked on a device by eye either: "did the check start before the row
 * landed" is a question about two curves, and the answer is a few frames wide.
 */
describe("the swipe's return", () => {
  const { mass, stiffness, damping } = SWIPE_RETURN_SPRING;
  /** Undamped natural frequency, rad/s. */
  const omega0 = Math.sqrt(stiffness / mass);
  /** Damping ratio. Below 1 is a spring you can see; at or above it is a snap. */
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  /** The decay envelope a free response rides home on: `e^-ζω₀t`. */
  const remainingAt = (ms: number) => Math.exp(-zeta * omega0 * (ms / 1000));

  it("is underdamped, so the row decelerates into place", () => {
    // At or above 1 there is no deceleration to see, only a snap.
    expect(zeta).toBeLessThan(1);
    // …but not so loose that the rebound opens a visible gap beside the row.
    // First overshoot, as a fraction of the distance travelled.
    const overshoot = Math.exp((-Math.PI * zeta) / Math.sqrt(1 - zeta * zeta));
    expect(overshoot).toBeLessThan(0.05);
  });

  it("does not clamp the overshoot away", () => {
    // Clamping halts the spring the frame it crosses zero, cutting off the
    // settle that choosing ζ < 1 exists to produce.
    expect(SWIPE_RETURN_SPRING.overshootClamping).toBe(false);
  });

  it("is over before the completed row starts to fade", () => {
    // The panel behind the row stays mounted until the spring ends, and it
    // shows through a fading row. The energy left is the envelope squared.
    const { energyThreshold } = SWIPE_RETURN_SPRING;
    const endsAt = (-Math.log(energyThreshold) / (2 * zeta * omega0)) * 1000;
    expect(endsAt).toBeLessThan(SWIPE_RETURN_MS + TASK_COMPLETE_HOLD_MS / 2);
    // And it ends where the eye cannot see it stop: within 1% of the travel.
    expect(remainingAt(endsAt)).toBeLessThanOrEqual(0.0101);
  });

  it("ticks the task off as the row lands, not while it travels", () => {
    // Home by any reading the eye takes: under 5% of the distance left.
    expect(remainingAt(SWIPE_RETURN_MS)).toBeLessThan(0.05);
    // And not a stall afterwards — a whole further envelope's worth of waiting
    // would be the gesture hesitating on the app's most repeated action.
    expect(remainingAt(SWIPE_RETURN_MS)).toBeGreaterThan(0.005);
  });

  it("delays the completion without extending it", () => {
    // The 680ms exit envelope, the hold the write waits out and the undo window
    // all start after the tick, and none of them move. What has to hold is
    // that the whole sequence still fits inside the window that can undo it.
    expect(SWIPE_RETURN_MS + TASK_COMPLETE_EXIT_MS).toBeLessThan(
      UNDO_TOAST_TTL_MS
    );
  });
});
