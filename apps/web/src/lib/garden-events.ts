// "A task was just finished, so today may now be a day worked."
//
// The garden panel listens for this and re-reads its days. It is announced
// from CompletionStreakProvider's claimStreakDay, which every row calls when
// it completes a task, so there is one place that knows and no polling.
export const GARDEN_MAY_HAVE_GROWN_EVENT = "do-done:garden-may-have-grown";

export function announceGardenMayHaveGrown(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(GARDEN_MAY_HAVE_GROWN_EVENT));
}
