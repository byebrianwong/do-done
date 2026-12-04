"use client";

/**
 * Small animations for everyday moments on web: a task the user just added
 * lands with a bounce, a chip that just took a value pops, and a count that
 * just changed bumps.
 *
 * The curve, scales and durations come from `@do-done/shared`'s
 * `happy-motion.ts`, so web and mobile overshoot by the same amount. Menus and
 * popovers use the CSS class `.dd-pop-in` instead, because they animate on
 * mount and a class is all a mount needs.
 *
 * Everything here uses `Element.animate`. It runs on top of the element's
 * inline styles and CSS transitions without writing to them, which matters for
 * the row shell: its opacity and grid track belong to the completion and
 * delete exits.
 *
 * Reduce Motion skips all of it. jsdom has no `Element.animate`, so tests
 * skip it too.
 */

import { useEffect, useRef } from "react";
import {
  ARRIVE_RING_DELAY_MS,
  ARRIVE_RING_FROM_SCALE,
  ARRIVE_RING_POP_MS,
  COUNT_BUMP_MS,
  COUNT_BUMP_SCALE,
  HAPPY_EASE_CSS,
  PICK_POP_DIP_SCALE,
  PICK_POP_MS,
  PICK_POP_PEAK_SCALE,
  POP_IN_MS,
} from "@do-done/shared";
import { prefersReducedMotion } from "./use-row-exit";

function canAnimate(el: Element | null): el is HTMLElement {
  return (
    el != null &&
    typeof (el as HTMLElement).animate === "function" &&
    !prefersReducedMotion()
  );
}

// ─── Arrivals ───────────────────────────────────────────────────────────────

/**
 * Ids of tasks the user just created, with when the mark runs out.
 *
 * A row cannot tell "I was just created" from "the page loaded" or "I scrolled
 * into a virtualized list", so the create marks the id and the row asks once
 * as it mounts. Same shape as mobile's `lib/row-arrival.ts`.
 */
const arrivals = new Map<string, number>();

/** How long a mark waits for its row. The refresh can take a few seconds. */
export const ARRIVAL_WAIT_MS = 8_000;

/**
 * How long a mark lasts once a row has claimed it. Long enough for a second
 * list showing the same task to claim it too, short enough that scrolling back
 * to the row later does nothing.
 */
export const ARRIVAL_CLAIMED_MS = 600;

function live(id: string, now: number): boolean {
  const until = arrivals.get(id);
  if (until == null) return false;
  if (until < now) {
    arrivals.delete(id);
    return false;
  }
  return true;
}

/** Mark a task the user just created, so its row bounces in when it mounts. */
export function markArrival(id: string, now: number = Date.now()): void {
  arrivals.set(id, now + ARRIVAL_WAIT_MS);
}

/**
 * True if the row for `id` should play its arrival. Claims the mark, which
 * then lasts {@link ARRIVAL_CLAIMED_MS}.
 */
export function claimArrival(id: string, now: number = Date.now()): boolean {
  if (!live(id, now)) return false;
  arrivals.set(id, Math.min(arrivals.get(id)!, now + ARRIVAL_CLAIMED_MS));
  return true;
}

/**
 * True while `id` is marked, without claiming it. The row watcher uses this to
 * leave an arriving row to its own animation rather than fading it as well.
 */
export function isArriving(id: string, now: number = Date.now()): boolean {
  return live(id, now);
}

/** Test seam. */
export function resetArrivals(): void {
  arrivals.clear();
}

/**
 * Arrivals already playing, by task id: when each started and the elements
 * playing it.
 *
 * React can remount a row moments after it first mounted (the list re-keys as
 * the refresh lands, and the demo store renders once before it). A remount is
 * a new element, so without this the row would bounce twice. A remounted row
 * picks up the bounce where the old element left off instead.
 */
const playing = new Map<string, { start: number; els: HTMLElement[] }>();

/**
 * Bounce a new row in: it drops 6px into place and settles, and its ring pops
 * up from half size as the row finishes arriving.
 *
 * The row does not overshoot its height. A height that overshot would push
 * the rows below it down and back. The ring moves nothing else, so the ring is
 * the part that bounces.
 */
export function playArrival(id: string, shell: HTMLElement | null): void {
  if (!canAnimate(shell)) return;
  const now = performance.now();
  const prior = playing.get(id);
  // Already bouncing. React's StrictMode runs a mount effect twice on the
  // same element in development.
  if (prior?.els.includes(shell)) return;
  // A second list showing the same task starts its own bounce. A remount of
  // the same row (its earlier element is gone from the page) continues one.
  const remount = prior != null && prior.els.some((el) => !el.isConnected);
  const elapsed = remount ? now - prior.start : 0;
  const entry = remount ? prior : { start: now, els: [] as HTMLElement[] };
  entry.els = entry.els.filter((el) => el.isConnected);
  entry.els.push(shell);
  playing.set(id, entry);
  setTimeout(() => {
    if (playing.get(id) === entry) playing.delete(id);
  }, ARRIVE_RING_DELAY_MS + ARRIVE_RING_POP_MS + ARRIVAL_CLAIMED_MS);

  const row = shell.animate(
    [
      { opacity: 0, transform: "translateY(-6px) scale(0.98)" },
      { opacity: 1, transform: "none" },
    ],
    { duration: POP_IN_MS + 60, easing: HAPPY_EASE_CSS, fill: "backwards" }
  );
  const ring = shell
    .querySelector<HTMLElement>(".dd-ring")
    ?.animate(
      [
        { transform: `scale(${ARRIVE_RING_FROM_SCALE})` },
        { transform: "scale(1)" },
      ],
      {
        duration: ARRIVE_RING_POP_MS,
        delay: ARRIVE_RING_DELAY_MS,
        easing: HAPPY_EASE_CSS,
        fill: "backwards",
      }
    );
  if (elapsed > 0) {
    row.currentTime = elapsed;
    if (ring) ring.currentTime = elapsed;
  }
}

// ─── Pops on change ─────────────────────────────────────────────────────────

/** A chip that just took a value dips, pops past its size, and settles. */
export function playPickPop(el: Element | null): void {
  if (!canAnimate(el)) return;
  el.animate(
    [
      { transform: "scale(1)", easing: "ease-out" },
      { transform: `scale(${PICK_POP_DIP_SCALE})`, offset: 0.25, easing: "ease-out" },
      { transform: `scale(${PICK_POP_PEAK_SCALE})`, offset: 0.6, easing: HAPPY_EASE_CSS },
      { transform: "scale(1)" },
    ],
    { duration: PICK_POP_MS }
  );
}

/** A count that just changed grows and settles back. */
export function playCountBump(el: Element | null): void {
  if (!canAnimate(el)) return;
  el.animate(
    [
      { transform: "scale(1)" },
      { transform: `scale(${COUNT_BUMP_SCALE})`, offset: 0.35 },
      { transform: "scale(1)" },
    ],
    { duration: COUNT_BUMP_MS, easing: "ease-out" }
  );
}

/**
 * A ref that plays `play` on its element whenever `value` changes after the
 * first render. The first render is skipped, so a page load or a remount
 * animates nothing. Only a change the user can watch happen does.
 *
 * Values compare with `Object.is`, so pass a primitive (an id, a date string,
 * a count) rather than an object rebuilt on every render.
 */
export function usePopOnChange<T extends HTMLElement>(
  value: unknown,
  play: (el: Element | null) => void
) {
  const ref = useRef<T>(null);
  const previous = useRef(value);
  useEffect(() => {
    if (Object.is(previous.current, value)) return;
    previous.current = value;
    play(ref.current);
  }, [value, play]);
  return ref;
}
