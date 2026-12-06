// Device-scoped visibility for the garden panel.
//
// Stored in a cookie (not localStorage) so the server can read it during SSR
// and render the correct layout with no flash: hiding or showing a whole 320px
// column would visibly jump if we waited for a post-mount localStorage read.
//
// Per-device by design: "more screen space" is a property of the screen you're
// on (a wide monitor vs. a laptop), not your account, so it does not sync.

export const GARDEN_HIDDEN_COOKIE = "dodone_garden_hidden";

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

/** Persist the preference on the client. The server reads it with cookies(). */
export function writeGardenHiddenCookie(hidden: boolean): void {
  if (typeof document === "undefined") return;
  document.cookie = `${GARDEN_HIDDEN_COOKIE}=${
    hidden ? "1" : "0"
  }; path=/; max-age=${ONE_YEAR_SECONDS}; samesite=lax`;
}

// A window event any surface (the command palette) can dispatch to flip the
// panel. AppShell owns the state and listens for it, the same pattern as
// OPEN_QUICK_ADD_EVENT.
export const TOGGLE_GARDEN_PANEL_EVENT = "do-done:toggle-garden-panel";

export function toggleGardenPanel(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(TOGGLE_GARDEN_PANEL_EVENT));
}
