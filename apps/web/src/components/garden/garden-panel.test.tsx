import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { buildGarden, gardenSeed } from "@do-done/shared";
import { GardenPanelView } from "./GardenPanel";

// jsdom has no WebGL. The canvas is covered by the renderer's own tests and
// by driving /demo in a browser; this checks the words around it.
vi.mock("./GardenCanvas", () => ({
  GardenCanvas: ({ zen }: { zen?: boolean }) => <div data-testid="canvas" data-zen={String(!!zen)} />,
}));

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

describe("zen mode", () => {
  // jsdom has <dialog> but not showModal or close. These keep the parts the
  // component relies on: the open attribute, and focus moving to the autofocus
  // button. That the page behind is unreachable is the browser's doing and was
  // checked in one.
  const proto = HTMLDialogElement.prototype as unknown as Record<string, unknown>;
  beforeAll(() => {
    proto.showModal = function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
      this.querySelector("button")?.focus();
    };
    proto.close = function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    };
  });
  afterAll(() => {
    delete proto.showModal;
    delete proto.close;
  });

  const open = () => {
    render(<GardenPanelView state={g(run(30))} today={TODAY} />);
    fireEvent.click(screen.getByRole("button", { name: "Expand the garden" }));
    return screen.getByRole("dialog", { name: "Your garden" });
  };

  it("moves the one canvas into the dialog, focuses the close button and locks the page's scroll", () => {
    const dialog = open();
    expect(screen.getAllByTestId("canvas")).toHaveLength(1);
    expect(within(dialog).getByTestId("canvas")).toHaveAttribute("data-zen", "true");
    expect(within(dialog).getByText("30 days worked")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close the garden" })).toHaveFocus();
    expect(document.body.style.overflow).toBe("hidden");
  });

  it.each([
    ["the close button", () => fireEvent.click(screen.getByRole("button", { name: "Close the garden" }))],
    ["Escape", () => fireEvent.keyDown(document.body, { key: "Escape" })],
  ])("closes with %s, and gives back the canvas, the scroll and the focus", async (_name, close) => {
    open();
    const canvas = screen.getByTestId("canvas");
    close();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    // The same element, not a new one: a second canvas would be a second
    // WebGL context and would lose the angle the garden was turned to.
    expect(screen.getByTestId("canvas")).toBe(canvas);
    expect(canvas).toHaveAttribute("data-zen", "false");
    expect(document.body.style.overflow).toBe("");
    await waitFor(() => expect(screen.getByRole("button", { name: "Expand the garden" })).toHaveFocus());
  });

  it("keeps the app's shortcuts from firing behind it", () => {
    const onKey = vi.fn();
    window.addEventListener("keydown", onKey);
    open();
    fireEvent.keyDown(document.body, { key: "p" });
    expect(onKey).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "Escape" });
    fireEvent.keyDown(document.body, { key: "p" });
    expect(onKey).toHaveBeenCalledTimes(1);
    window.removeEventListener("keydown", onKey);
  });

  it("offers nothing to expand while there is no garden", () => {
    render(<GardenPanelView state={null} failed today={TODAY} />);
    expect(screen.queryByRole("button", { name: "Expand the garden" })).not.toBeInTheDocument();
  });
});
