import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { GardenZoomButtons } from "./GardenZoomButtons";

describe("GardenZoomButtons", () => {
  it("zooms in and out by the same step", () => {
    const onZoom = vi.fn();
    render(<GardenZoomButtons canZoomIn canZoomOut onZoom={onZoom} />);
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(onZoom.mock.calls[0][0]).toBeGreaterThan(1);
    expect(onZoom.mock.calls[0][0] * onZoom.mock.calls[1][0]).toBeCloseTo(1);
  });

  it("does nothing at a limit, and keeps the keyboard focus there", () => {
    const onZoom = vi.fn();
    render(<GardenZoomButtons canZoomIn={false} canZoomOut onZoom={onZoom} />);
    const button = screen.getByRole("button", { name: "Zoom in" });
    button.focus();
    fireEvent.click(button);
    expect(onZoom).not.toHaveBeenCalled();
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveFocus();
  });
});
