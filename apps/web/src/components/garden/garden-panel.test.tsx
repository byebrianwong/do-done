import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { buildGarden, gardenSeed } from "@do-done/shared";
import { GardenPanelView } from "./GardenPanel";

// jsdom has no WebGL. The canvas is covered by the renderer's own tests and
// by driving /demo in a browser; this checks the words around it.
vi.mock("./GardenCanvas", () => ({ GardenCanvas: () => <div data-testid="canvas" /> }));

const TODAY = "2026-12-06";
const seed = gardenSeed("u");
const run = (count: number, endsDaysAgo = 0) =>
  Array.from({ length: count }, (_, i) => new Date(Date.UTC(2026, 11, 6 - endsDaysAgo - (count - 1 - i))).toISOString().slice(0, 10));
const g = (days: string[]) => buildGarden({ days, today: TODAY, seed });

describe("GardenPanelView", () => {
  it("invites the first task on an empty garden", () => {
    render(<GardenPanelView state={g([])} today={TODAY} />);
    expect(screen.getByText("Finish a task to plant the first seed.")).toBeInTheDocument();
  });

  it("counts days worked and says when the last one was", () => {
    render(<GardenPanelView state={g(run(30, 1))} today={TODAY} />);
    expect(screen.getByText("30 days worked")).toBeInTheDocument();
    expect(screen.getByText("Last finished task: yesterday.")).toBeInTheDocument();
    expect(screen.getByText("The cherry tree is a sapling.")).toBeInTheDocument();
  });

  it("says it is wilting and how to bring it back", () => {
    render(<GardenPanelView state={g(run(30, 12))} today={TODAY} />);
    expect(screen.getByText("It's closed up. Finishing a task brings it halfway back.")).toBeInTheDocument();
  });

  it("says it is coming back on the first day worked after a wilt", () => {
    render(<GardenPanelView state={g([...run(30, 30), TODAY])} today={TODAY} />);
    expect(screen.getByText("It's coming back. One more day with a finished task restores it.")).toBeInTheDocument();
  });

  it("tells a failed read apart from an empty garden", () => {
    render(<GardenPanelView state={null} failed today={TODAY} />);
    expect(screen.getByText(/Couldn't load your garden/)).toBeInTheDocument();
    expect(screen.queryByTestId("canvas")).not.toBeInTheDocument();
  });
});
