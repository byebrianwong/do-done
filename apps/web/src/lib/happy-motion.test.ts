import { beforeEach, describe, expect, it } from "vitest";
import {
  ARRIVAL_CLAIMED_MS,
  ARRIVAL_WAIT_MS,
  claimArrival,
  isArriving,
  markArrival,
  resetArrivals,
} from "./happy-motion";

describe("arrival marks", () => {
  beforeEach(() => resetArrivals());

  it("plays only for a task the user just created", () => {
    expect(claimArrival("a", 0)).toBe(false);
    markArrival("a", 0);
    expect(claimArrival("a", 100)).toBe(true);
  });

  it("waits for a slow refresh, then gives up", () => {
    markArrival("a", 0);
    expect(isArriving("a", ARRIVAL_WAIT_MS - 1)).toBe(true);
    expect(claimArrival("a", ARRIVAL_WAIT_MS + 1)).toBe(false);
  });

  it("lets a second list claim it briefly, then stops", () => {
    // A task can show in two lists at once (Today and a project, say); both
    // rows should arrive. Scrolling back to it later should not.
    markArrival("a", 0);
    expect(claimArrival("a", 1000)).toBe(true);
    expect(claimArrival("a", 1000 + ARRIVAL_CLAIMED_MS - 1)).toBe(true);
    expect(claimArrival("a", 1000 + ARRIVAL_CLAIMED_MS + 1)).toBe(false);
  });

  it("does not extend a mark that is about to run out", () => {
    markArrival("a", 0);
    const nearlyOut = ARRIVAL_WAIT_MS - 100;
    expect(claimArrival("a", nearlyOut)).toBe(true);
    expect(isArriving("a", ARRIVAL_WAIT_MS + 1)).toBe(false);
  });
});
