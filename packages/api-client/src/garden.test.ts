import { describe, it, expect } from "vitest";
import { GardenApi } from "./garden.js";

/** A chainable stub that answers each awaited query with the next result. */
function stub(results: { data: unknown; error: unknown }[]) {
  let next = 0;
  const calls: [string, unknown[]][] = [];
  const b: Record<string, unknown> = { calls };
  for (const m of ["from", "select", "order", "eq", "range"]) {
    b[m] = (...args: unknown[]) => {
      calls.push([m, args]);
      return b;
    };
  }
  b.then = (resolve: (v: unknown) => unknown) => resolve(results[next++] ?? { data: [], error: null });
  return b as Record<string, unknown> & { calls: [string, unknown[]][] };
}

describe("GardenApi.days", () => {
  it("returns the days oldest first, scoped to the user", async () => {
    const s = stub([{ data: [{ day: "2026-12-01" }, { day: "2026-12-03" }], error: null }]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await new GardenApi(s as any, "user-1").days();
    expect(error).toBeNull();
    expect(data).toEqual(["2026-12-01", "2026-12-03"]);
    expect(s.calls).toContainEqual(["from", ["garden_days"]]);
    expect(s.calls).toContainEqual(["eq", ["user_id", "user-1"]]);
    expect(s.calls).toContainEqual(["order", ["day", { ascending: true }]]);
  });

  it("pages past the 1000-row cap", async () => {
    const full = Array.from({ length: 1000 }, (_, i) => ({ day: `d${i}` }));
    const s = stub([{ data: full, error: null }, { data: [{ day: "last" }], error: null }]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data } = await new GardenApi(s as any, "user-1").days();
    expect(data).toHaveLength(1001);
    expect(s.calls.filter((c) => c[0] === "range").map((c) => c[1])).toEqual([[0, 999], [1000, 1999]]);
  });

  it("reports an error with what it had read so far", async () => {
    const s = stub([{ data: null, error: new Error("boom") }]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await new GardenApi(s as any).days();
    expect(error?.message).toBe("boom");
    expect(data).toEqual([]);
  });
});
