import { describe, it, expect } from "vitest";
import { driftAngle, fovFor, gardenDistance, ZEN_DRIFT, ZEN_DRIFT_PERIOD_MS } from "./camera.js";

const DEFAULT_PHI = 0.92;

/** Where the block's outline lands on screen. 1 is the edge of the view. */
function extent(size: { rx: number; rz: number }, aspect: number, zen: boolean) {
  const t = Math.tan((fovFor(aspect) * Math.PI) / 360);
  const dist = gardenDistance(size, aspect, zen);
  let side = 0;
  let front = 0;
  for (let a = 0; a < Math.PI * 2; a += 0.02) {
    // The outline waves out by up to 7%, and the bevel adds a little more.
    const x = Math.cos(a) * (size.rx * 1.07 + 0.13);
    const z = Math.sin(a) * (size.rz * 1.07 + 0.13) - size.rz * 0.06;
    for (const y of [0, -0.7]) {
      const depth = dist - (z * Math.cos(DEFAULT_PHI) + y * Math.sin(DEFAULT_PHI));
      side = Math.max(side, Math.abs(x) / depth / (t * aspect));
      front = Math.max(front, (z * Math.sin(DEFAULT_PHI) - y * Math.cos(DEFAULT_PHI)) / depth / t);
    }
  }
  return { side, front };
}

const SIZES = [
  { rx: 2.9, rz: 2.1 },
  { rx: 7, rz: 5 },
  { rx: 17.1, rz: 11.9 },
];

describe("zen framing", () => {
  it("shows the whole block in every window shape, from a phone to an ultrawide", () => {
    for (const size of SIZES) {
      for (const aspect of [0.46, 0.75, 1.19, 1.25, 1.42, 1.6, 1.78, 2.4]) {
        const { side, front } = extent(size, aspect, true);
        expect(side, `side at ${aspect}`).toBeLessThan(0.96);
        expect(front, `front at ${aspect}`).toBeLessThan(0.98);
      }
    }
  });

  it("never stands closer than the small views do", () => {
    for (const size of SIZES) {
      for (const aspect of [0.46, 0.77, 1.42, 2.4]) {
        expect(gardenDistance(size, aspect, true)).toBeGreaterThanOrEqual(gardenDistance(size, aspect, false));
      }
    }
  });
});

describe("driftAngle", () => {
  it("starts where the camera already is, so entering never jumps", () => {
    expect(driftAngle(0)).toBe(0);
  });

  it("stays small and comes back", () => {
    expect(driftAngle(ZEN_DRIFT_PERIOD_MS / 4)).toBeCloseTo(ZEN_DRIFT);
    expect(driftAngle(ZEN_DRIFT_PERIOD_MS)).toBeCloseTo(0);
  });
});
