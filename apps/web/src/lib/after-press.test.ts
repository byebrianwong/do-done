import { afterEach, describe, expect, it, vi } from "vitest";
import { afterPress } from "./after-press";

describe("afterPress", () => {
  afterEach(() => window.dispatchEvent(new Event("pointerup")));

  it("runs at once when nothing is pressed, as when Tab moves the focus", () => {
    const fn = vi.fn();
    afterPress(fn);
    expect(fn).toHaveBeenCalledOnce();
  });

  it.each(["pointerup", "pointercancel"])("waits for %s, then runs once", async (end) => {
    const fn = vi.fn();
    window.dispatchEvent(new Event("pointerdown"));
    afterPress(fn);
    expect(fn).not.toHaveBeenCalled();
    window.dispatchEvent(new Event(end));
    // Not yet: the click that this press makes has still to be delivered.
    expect(fn).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(fn).toHaveBeenCalledOnce());
    window.dispatchEvent(new Event("pointerup"));
    expect(fn).toHaveBeenCalledOnce();
  });
});
