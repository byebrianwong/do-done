import { describe, expect, it } from "vitest";
import {
  buildGarden,
  cherryStageFor,
  clearingFor,
  countPlants,
  dayDiff,
  gardenSeed,
  wiltLevelFor,
} from "./engine.js";
import { CHERRY_MAX_STAGE, SPECIES } from "./catalogue.js";
import { gardenCaption } from "./copy.js";

/** `count` consecutive days ending on `last`, as YYYY-MM-DD. */
function run(last: string, count: number): string[] {
  const [y, m, d] = last.split("-").map(Number);
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const t = new Date(Date.UTC(y, m - 1, d - i));
    out.push(t.toISOString().slice(0, 10));
  }
  return out;
}

const SEED = gardenSeed("00000000-0000-4000-8000-000000000001");

describe("buildGarden", () => {
  it("starts empty, with no cherry, before the first day worked", () => {
    const g = buildGarden({ days: [], today: "2026-12-06", seed: SEED });
    expect(g.daysWorked).toBe(0);
    expect(g.cherryStage).toBe(-1);
    expect(g.plants).toEqual([]);
    expect(g.wilt).toBe(0);
    expect(g.lastWorked).toBeNull();
  });

  it("plants only the cherry seed on day one", () => {
    const g = buildGarden({ days: ["2026-12-06"], today: "2026-12-06", seed: SEED });
    expect(g.cherryStage).toBe(0);
    expect(g.plants).toEqual([]);
    expect(g.clearing.rz).toBeCloseTo(1.36, 1);
  });

  it("draws the same garden for the same history", () => {
    const days = run("2026-12-06", 60);
    const a = buildGarden({ days, today: "2026-12-06", seed: SEED });
    const b = buildGarden({ days: [...days].reverse(), today: "2026-12-06", seed: SEED });
    expect(b).toEqual(a);
  });

  it("draws a different garden for a different user", () => {
    const days = run("2026-12-06", 60);
    const a = buildGarden({ days, today: "2026-12-06", seed: SEED });
    const b = buildGarden({ days, today: "2026-12-06", seed: gardenSeed("someone-else") });
    expect(b.plants.map((p) => `${p.x},${p.z}`)).not.toEqual(a.plants.map((p) => `${p.x},${p.z}`));
  });

  it("never shrinks: another day worked keeps every plant where it was, at the same stage or higher", () => {
    const days = run("2026-12-06", 120);
    for (let n = 2; n < days.length; n += 7) {
      const before = buildGarden({ days: days.slice(0, n), today: days[n], seed: SEED });
      const after = buildGarden({ days: days.slice(0, n + 1), today: days[n], seed: SEED });
      expect(after.plants.length).toBeGreaterThanOrEqual(before.plants.length);
      for (const p of before.plants) {
        const q = after.plants.find((x) => x.id === p.id);
        expect(q, `plant ${p.id} kept`).toBeDefined();
        expect([q!.x, q!.z, q!.species]).toEqual([p.x, p.z, p.species]);
        expect(q!.stage).toBeGreaterThanOrEqual(p.stage);
      }
      expect(after.cherryStage).toBeGreaterThanOrEqual(before.cherryStage);
      expect(after.clearing.rz).toBeGreaterThanOrEqual(before.clearing.rz);
    }
  });

  it("keeps plants off the cherry's tiles and off each other, and inside the clearing", () => {
    const g = buildGarden({ days: run("2026-12-06", 365), today: "2026-12-06", seed: SEED });
    const seen = new Set<string>();
    for (const p of g.plants) {
      expect(Math.abs(p.x) <= 1 && Math.abs(p.z) <= 1, `plant on cherry at ${p.x},${p.z}`).toBe(false);
      const k = `${p.x},${p.z}`;
      expect(seen.has(k), `two plants on ${k}`).toBe(false);
      seen.add(k);
      expect((p.x / g.clearing.rx) ** 2 + (p.z / g.clearing.rz) ** 2).toBeLessThan(1);
    }
  });

  it("leaves most of the clearing as lawn", () => {
    const g = buildGarden({ days: run("2026-12-06", 365), today: "2026-12-06", seed: SEED });
    const cells = Math.PI * g.clearing.rx * g.clearing.rz;
    expect(g.plants.length / cells).toBeLessThanOrEqual(0.35);
    expect(g.plants.length).toBeGreaterThan(60);
  });

  it("holds species back until their day", () => {
    const g = buildGarden({ days: run("2026-12-06", 6), today: "2026-12-06", seed: SEED });
    for (const p of g.plants) expect(SPECIES[p.species].fromDay).toBeLessThanOrEqual(p.sproutedOn);
  });

  it("ignores days after today and malformed days", () => {
    const g = buildGarden({ days: ["2026-12-05", "2026-12-07", "nonsense", "2026-12-05"], today: "2026-12-06", seed: SEED });
    expect(g.daysWorked).toBe(1);
  });

  it("replays a thousand days quickly", () => {
    const days = run("2026-12-06", 1000);
    const t = performance.now();
    buildGarden({ days, today: "2026-12-06", seed: SEED });
    expect(performance.now() - t).toBeLessThan(250);
  });
});

describe("wilting", () => {
  const worked = run("2026-11-01", 30);

  it("does nothing for four full days away", () => {
    // Last worked 11-01, today 11-06: 11-02 to 11-05 are four days away.
    const g = buildGarden({ days: worked, today: "2026-11-06", seed: SEED });
    expect(g.daysAway).toBe(4);
    expect(g.wiltLevel).toBe(0);
  });

  it("droops from five days, closes from ten, sleeps from twenty-one", () => {
    expect(buildGarden({ days: worked, today: "2026-11-07", seed: SEED }).wiltLevel).toBe(1);
    expect(buildGarden({ days: worked, today: "2026-11-12", seed: SEED }).wiltLevel).toBe(2);
    expect(buildGarden({ days: worked, today: "2026-11-23", seed: SEED }).wiltLevel).toBe(3);
    expect(buildGarden({ days: worked, today: "2027-06-01", seed: SEED }).wiltLevel).toBe(3);
  });

  it("never removes plants while wilting", () => {
    const fine = buildGarden({ days: worked, today: "2026-11-01", seed: SEED });
    const asleep = buildGarden({ days: worked, today: "2027-06-01", seed: SEED });
    expect(asleep.plants).toEqual(fine.plants);
  });

  it("comes back halfway on the first day worked, and stays halfway until the next", () => {
    const back = [...worked, "2026-11-23"];
    const today = buildGarden({ days: back, today: "2026-11-23", seed: SEED });
    expect(today.recovering).toBe(true);
    expect(today.wiltLevel).toBe(3);
    expect(today.wilt).toBe(0.5);
    const nextMorning = buildGarden({ days: back, today: "2026-11-24", seed: SEED });
    expect(nextMorning.recovering).toBe(true);
    const again = buildGarden({ days: [...back, "2026-11-24"], today: "2026-11-24", seed: SEED });
    expect(again.recovering).toBe(false);
    expect(again.wilt).toBe(0);
  });

  it("maps days away to levels", () => {
    expect([0, 4, 5, 9, 10, 20, 21, 400].map(wiltLevelFor)).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
  });
});

describe("curves", () => {
  it("clears about 3×3 on day one, about 11×7 at a month, most of the field at a year", () => {
    // An ellipse this size holds the 3×3 tiles around the cherry.
    const d1 = clearingFor(1);
    expect(d1.rz * 2).toBeGreaterThan(2.5);
    expect(d1.rx * 2).toBeLessThan(4.5);
    const m = clearingFor(30);
    expect(m.rx * 2).toBeGreaterThan(10);
    expect(m.rz * 2).toBeCloseTo(7.2, 1);
    expect(clearingFor(365).rz).toBe(10.5);
    expect(clearingFor(5000).rz).toBe(12);
  });

  it("grows the cherry for a year", () => {
    expect(cherryStageFor(0)).toBe(-1);
    expect(cherryStageFor(1)).toBe(0);
    expect(cherryStageFor(364)).toBe(CHERRY_MAX_STAGE - 1);
    expect(cherryStageFor(365)).toBe(CHERRY_MAX_STAGE);
  });

  it("counts whole days across months and years", () => {
    expect(dayDiff("2026-12-31", "2027-01-01")).toBe(1);
    expect(dayDiff("2026-03-01", "2026-02-28")).toBe(-1);
  });

  it("counts plants by species, largest first", () => {
    const g = buildGarden({ days: run("2026-12-06", 90), today: "2026-12-06", seed: SEED });
    const counts = countPlants(g);
    expect(counts.reduce((s, c) => s + c.count, 0)).toBe(g.plants.length);
    for (let i = 1; i < counts.length; i++) expect(counts[i - 1].count).toBeGreaterThanOrEqual(counts[i].count);
  });
});

describe("gardenCaption", () => {
  it("invites the first task on an empty garden", () => {
    const c = gardenCaption(buildGarden({ days: [], today: "2026-12-06", seed: SEED }), "2026-12-06");
    expect(c).toEqual({ title: "Finish a task to plant the first seed.", last: null, note: null, wilting: false });
  });

  it("counts days worked, says when the last was, and names the cherry", () => {
    const c = gardenCaption(buildGarden({ days: run("2026-12-05", 30), today: "2026-12-06", seed: SEED }), "2026-12-06");
    expect(c.title).toBe("30 days worked");
    expect(c.last).toBe("Last finished task: yesterday.");
    expect(c.note).toBe("The cherry tree is a sapling.");
  });

  it("warns while wilting and says how to bring it back", () => {
    const c = gardenCaption(buildGarden({ days: run("2026-11-24", 30), today: "2026-12-06", seed: SEED }), "2026-12-06");
    expect(c.wilting).toBe(true);
    expect(c.note).toBe("It's closed up. Finishing a task brings it halfway back.");
    expect(c.last).toBe("Last finished task: 12 days ago.");
  });

  it("never uses the word due", () => {
    for (const today of ["2026-12-06", "2026-12-20", "2027-03-01"]) {
      const c = gardenCaption(buildGarden({ days: run("2026-12-05", 40), today, seed: SEED }), today);
      expect(JSON.stringify(c)).not.toMatch(/\bdue\b/i);
    }
  });
});
