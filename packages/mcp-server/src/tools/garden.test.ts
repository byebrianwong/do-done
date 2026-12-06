import { describe, it, expect } from "vitest";
import { buildGarden, gardenSeed } from "@do-done/shared";
import { describeGarden } from "./garden.js";

const seed = gardenSeed("user-1");

function days(n: number, lastDay = 6): string[] {
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 11, lastDay - (n - 1 - i))).toISOString().slice(0, 10));
}

describe("describeGarden", () => {
  it("explains an unstarted garden", () => {
    expect(describeGarden(buildGarden({ days: [], today: "2026-12-06", seed }))).toMatch(/hasn't been started/);
  });

  it("reports days worked, the cherry and health", () => {
    const text = describeGarden(buildGarden({ days: days(30), today: "2026-12-06", seed }));
    expect(text).toContain("Days worked: 30 (last on 2026-12-06).");
    expect(text).toContain("Cherry tree: a sapling.");
    expect(text).toContain("It is healthy.");
    expect(text).not.toMatch(/\bdue\b/i);
  });

  it("says when it is wilting and how to bring it back", () => {
    const text = describeGarden(buildGarden({ days: days(30), today: "2026-12-20", seed }));
    expect(text).toMatch(/It is closed up after 13 days without a finished task/);
  });
});
