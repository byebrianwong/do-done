import { describe, expect, it } from "vitest";
import { planRowMotion, type RowSnapshot } from "./row-motion";

const VIEWPORT = 800;
const ROW = 40;

/** A row at slot `i` of a list, `connected` while it is still in the DOM. */
function row(id: string, i: number, connected = true, left = 0): RowSnapshot {
  const top = 100 + i * ROW;
  return {
    id,
    rect: { top, left, bottom: top + ROW, height: ROW },
    el: { isConnected: connected },
  };
}

describe("planRowMotion", () => {
  it("fades a row that left and glides the rows below it up", () => {
    const before = [row("a", 0), row("b", 1, false), row("c", 2), row("d", 3)];
    const after = [row("a", 0), row("c", 1), row("d", 2)];
    const plan = planRowMotion(before, after, VIEWPORT)!;

    expect(plan.departed.map((r) => r.id)).toEqual(["b"]);
    // "a" did not move, so it gets nothing. The two below start a row lower.
    expect(plan.moved.map((m) => [m.to.id, m.dy])).toEqual([
      ["c", ROW],
      ["d", ROW],
    ]);
    expect(plan.arrived).toEqual([]);
  });

  it("matches a task by id when it lands in another group as a new element", () => {
    // Upcoming: "b" moves from today to a later day and React remounts it.
    const before = [row("a", 0), row("b", 1, false), row("c", 2)];
    const after = [row("a", 0), row("c", 1), row("b", 4)];
    const plan = planRowMotion(before, after, VIEWPORT)!;

    expect(plan.departed).toEqual([]);
    const b = plan.moved.find((m) => m.to.id === "b")!;
    expect(b.dy).toBe(-3 * ROW);
  });

  it("fades in a row that arrived", () => {
    const before = [row("a", 0), row("b", 1)];
    const after = [row("a", 0), row("new", 1), row("b", 2)];
    const plan = planRowMotion(before, after, VIEWPORT)!;

    expect(plan.arrived.map((r) => r.id)).toEqual(["new"]);
    expect(plan.moved.map((m) => m.to.id)).toEqual(["b"]);
  });

  it("pairs two rows of the same task in document order", () => {
    const before = [row("a", 0), row("a", 1), row("b", 2)];
    const after = [row("a", 0), row("a", 1), row("b", 2)];
    const plan = planRowMotion(before, after, VIEWPORT)!;

    expect(plan).toEqual({ departed: [], moved: [], arrived: [] });
  });

  it("ignores rows that are off screen at both ends", () => {
    const below = (id: string, i: number, connected = true) =>
      row(id, i + 100, connected);
    const before = [row("a", 0), below("x", 0, false), below("y", 1)];
    const after = [row("a", 0), below("y", 0)];
    const plan = planRowMotion(before, after, VIEWPORT)!;

    expect(plan).toEqual({ departed: [], moved: [], arrived: [] });
  });

  it("skips a change that replaces most of the list, like a navigation", () => {
    const before = ["a", "b", "c", "d", "e"].map((id, i) =>
      row(id, i, false)
    );
    const after = ["v", "w", "x", "y", "z"].map((id, i) => row(id, i));
    expect(planRowMotion(before, after, VIEWPORT)).toBeNull();
  });

  it("still animates the last row of a short list leaving", () => {
    const plan = planRowMotion([row("a", 0, false)], [], VIEWPORT)!;
    expect(plan.departed.map((r) => r.id)).toEqual(["a"]);
  });

  it("does not ghost a row that is still in the DOM", () => {
    // Collapsed by its own exit and refreshed out later: zero height, so it
    // has nothing left to fade, and a connected row is not gone.
    const collapsed: RowSnapshot = {
      id: "b",
      rect: { top: 140, left: 0, bottom: 140, height: 0 },
      el: { isConnected: false },
    };
    const plan = planRowMotion([row("a", 0), collapsed], [row("a", 0)], VIEWPORT)!;
    expect(plan.departed).toEqual([]);
  });

  it("leaves a gliding row alone when its place in the layout did not change", () => {
    // Drawn 30px above its slot by a glide still in flight. A later DOM change
    // that does not move it must not restart the glide.
    const gliding = (connected = true): RowSnapshot => ({
      ...row("b", 1, connected),
      rect: { top: 110, left: 0, bottom: 150, height: ROW },
      layout: row("b", 1).rect,
    });
    const plan = planRowMotion(
      [row("a", 0), gliding()],
      [row("a", 0), gliding()],
      VIEWPORT
    )!;
    expect(plan.moved).toEqual([]);
  });

  it("starts a new glide from where a gliding row is drawn", () => {
    const before: RowSnapshot = {
      ...row("b", 1),
      rect: { top: 110, left: 0, bottom: 150, height: ROW },
      layout: row("b", 1).rect,
    };
    const plan = planRowMotion([before], [row("b", 3)], VIEWPORT)!;
    // Drawn at 110, now laid out at 220.
    expect(plan.moved.map((m) => m.dy)).toEqual([110 - 220]);
  });
});
