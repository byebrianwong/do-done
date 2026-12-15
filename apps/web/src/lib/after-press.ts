/**
 * Run `fn` once the pointer press in progress has finished, or now if the
 * pointer is up.
 *
 * For a composer that collapses when it loses focus. A press elsewhere takes
 * the focus on mouse-down. Collapsing right then moves everything below it up
 * while the button is still held, so the release lands on a different element
 * and the browser fires no click. The first click on a task after adding one
 * did nothing for that reason.
 */
export function afterPress(fn: () => void): void {
  if (!pressed) {
    fn();
    return;
  }
  const done = () => {
    window.removeEventListener("pointerup", done);
    window.removeEventListener("pointercancel", done);
    // The click follows the pointerup, so wait for it to be delivered too.
    setTimeout(fn, 0);
  };
  window.addEventListener("pointerup", done);
  window.addEventListener("pointercancel", done);
}

let pressed = false;
if (typeof window !== "undefined") {
  // Capture phase, so this runs before any handler that stops the event and
  // before the blur that the press causes.
  window.addEventListener("pointerdown", () => (pressed = true), true);
  window.addEventListener("pointerup", () => (pressed = false), true);
  window.addEventListener("pointercancel", () => (pressed = false), true);
}
