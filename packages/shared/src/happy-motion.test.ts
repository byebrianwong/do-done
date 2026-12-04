import { describe, it, expect } from "vitest";
import {
  ARRIVE_RING_DELAY_MS,
  ARRIVE_RING_POP_MS,
  COUNT_BUMP_MS,
  COUNT_BUMP_RISE_MS,
  HAPPY_EASE,
  HAPPY_EASE_CSS,
  HAPPY_SPRING,
  PICK_POP_DIP_MS,
  PICK_POP_DIP_SCALE,
  PICK_POP_PEAK_SCALE,
  PICK_POP_RISE_MS,
  COUNT_BUMP_SCALE,
  PICK_POP_MS,
  POP_IN_MS,
  bezierPeak,
  springDampingRatio,
  springOvershoot,
} from "./happy-motion.js";
import { TASK_COMPLETE_EXIT_MS } from "./constants.js";

describe("happy motion", () => {
  it("overshoots gently on web: between 3% and 7%", () => {
    const peak = bezierPeak(HAPPY_EASE);
    expect(peak).toBeGreaterThan(1.03);
    expect(peak).toBeLessThan(1.07);
  });

  it("overshoots about as much on mobile as on web", () => {
    // The two platforms should feel the same. Within two points is close
    // enough that nobody holding a phone and a laptop could tell.
    const mobile = springOvershoot(HAPPY_SPRING);
    const web = bezierPeak(HAPPY_EASE) - 1;
    expect(Math.abs(mobile - web)).toBeLessThan(0.02);
  });

  it("is quieter than the tab press, which confirms a navigation", () => {
    // TAB_PRESS_SPRING lives in apps/mobile; its ratio is about 0.54.
    expect(springDampingRatio(HAPPY_SPRING)).toBeGreaterThan(0.6);
    expect(springDampingRatio(HAPPY_SPRING)).toBeLessThan(1);
  });

  it("finishes every everyday moment well inside the completion envelope", () => {
    // These play many times a session. None may take longer to watch than
    // ticking a task off does.
    for (const ms of [
      POP_IN_MS,
      PICK_POP_MS,
      COUNT_BUMP_MS,
      ARRIVE_RING_DELAY_MS + ARRIVE_RING_POP_MS,
    ]) {
      expect(ms).toBeLessThan(TASK_COMPLETE_EXIT_MS);
    }
  });

  it("pops a chip less than it bumps a count", () => {
    // A count is read at a glance from across the list; a chip is under the
    // finger that just set it. The chip needs less to be seen.
    expect(PICK_POP_DIP_SCALE).toBeLessThan(1);
    expect(PICK_POP_PEAK_SCALE).toBeGreaterThan(1);
    expect(PICK_POP_PEAK_SCALE).toBeLessThan(COUNT_BUMP_SCALE);
  });

  it("spends a small part of each mobile pop on the wind-up", () => {
    expect(PICK_POP_DIP_MS + PICK_POP_RISE_MS).toBeLessThan(PICK_POP_MS);
    expect(PICK_POP_DIP_MS).toBeLessThan(PICK_POP_MS / 3);
    expect(COUNT_BUMP_RISE_MS).toBeLessThan(COUNT_BUMP_MS / 2);
  });

  it("writes the curve as a CSS value", () => {
    expect(HAPPY_EASE_CSS).toBe("cubic-bezier(0.34, 1.4, 0.64, 1)");
  });
});
