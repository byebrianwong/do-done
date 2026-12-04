import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  HAPPY_EASE_CSS,
  POP_IN_FROM_SCALE,
  POP_IN_MS,
} from "@do-done/shared";

/**
 * The menu pop-in is CSS, so its curve and timing are written twice: once in
 * `@do-done/shared` and once as custom properties in `globals.css`. Nothing
 * else would notice the two drifting apart, and mobile reads the shared copy,
 * so a drift is the two platforms bouncing differently.
 */
const css = readFileSync(resolve(__dirname, "globals.css"), "utf8");

function customProperty(name: string): string | undefined {
  const match = css.match(new RegExp(`${name}:\\s*([^;]+);`));
  return match?.[1].trim();
}

describe("happy motion in globals.css", () => {
  it("uses the shared overshoot curve", () => {
    expect(customProperty("--dd-happy-ease")).toBe(HAPPY_EASE_CSS);
  });

  it("uses the shared pop-in duration and scale", () => {
    expect(customProperty("--dd-pop-in-ms")).toBe(`${POP_IN_MS}ms`);
    expect(customProperty("--dd-pop-in-from-scale")).toBe(`${POP_IN_FROM_SCALE}`);
  });

  it("switches the pop-in off under reduced motion", () => {
    const reduced = css.match(
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.dd-pop-in\s*\{\s*animation:\s*none;/
    );
    expect(reduced).not.toBeNull();
  });
});
