"use client";

import {
  TASK_MOVE_COLLAPSE_MS,
  TASK_MOVE_FADE_MS,
} from "@do-done/shared";
import { prefersReducedMotion } from "@/lib/use-row-exit";

/**
 * Animates task rows when a write changes which rows a list shows, or where.
 *
 * Most edits on web end in `router.refresh()`. The server renders the list
 * again and React swaps it in, so a rescheduled task used to vanish in one
 * frame and every row below it jumped up a row height. The row could not
 * animate itself out, because it does not know whether the edit takes it out
 * of the list it is in: Today drops a task moved to tomorrow, Upcoming moves
 * it to another day, All keeps it where it is. Only the new render knows.
 *
 * So this watches the rows instead of predicting them. Between `beginRowMotion`
 * and the end it returns, it measures every row once per frame. When the DOM
 * changes, it compares the last measurement with the new layout and plays:
 *
 *   - a row that left fades out where it stood (a detached copy of it does);
 *   - the rows that stayed glide from their old place to their new one, after
 *     the fade, so the gap closes the way mobile's move exit closes it;
 *   - a row with the same task id in a new place glides there, across groups
 *     too, since rows are matched by task id and not by DOM node;
 *   - a row that arrived fades in.
 *
 * It uses `Element.animate`, which composes over the rows' own inline styles
 * and transitions without writing to them, so React's styles are never
 * touched. Rows mark themselves with `data-task-shell` (see `TaskItem`).
 *
 * It only runs while a write is in flight, so a page load or a navigation is
 * never animated. A change that replaces most of the list (a navigation that
 * lands during a write) is skipped rather than animated.
 */

const SHELL_ATTR = "data-task-shell";
const SELECTOR = `[${SHELL_ATTR}]`;

/** Glides decelerate: the row is arriving at a place, not leaving one. */
const GLIDE_EASING = "cubic-bezier(0.2, 0, 0, 1)";

/** Above the rows, below the sticky page bar (z-20) and section headers (z-10). */
const GHOST_Z_INDEX = "5";

/**
 * More rows than this leaving at once reads as a different page, not an edit.
 * Ghosting a whole list would be a screen full of fading copies.
 */
const MAX_GHOSTS = 8;

/** A watch that is never ended still stops, so a lost signal costs nothing. */
const MAX_WATCH_MS = 10_000;

interface Sample {
  el: HTMLElement;
  id: string;
  /** Where the row is drawn this frame, glide included. */
  rect: DOMRect;
  /** Where the row sits in the layout, without its glide. */
  layout: RowRect;
}

type RowRect = Pick<DOMRect, "top" | "left" | "bottom" | "height">;

let openWatches = 0;
let frame: number | null = null;
let observer: MutationObserver | null = null;
let dirty = false;
let stopping = false;
let maxTimer: ReturnType<typeof setTimeout> | null = null;
let lastSample: Sample[] = [];
let lastPath = "";
const glides = new WeakMap<HTMLElement, Animation>();

/**
 * The row's layout box: its drawn box less the glide's translation. A glide is
 * the only transform this module puts on a row, so only a gliding row needs the
 * computed style read.
 */
function layoutOf(el: HTMLElement, rect: DOMRect): RowRect {
  const anim = glides.get(el);
  if (!anim || anim.playState === "finished" || anim.playState === "idle") {
    return rect;
  }
  const t = getComputedStyle(el).transform;
  if (!t || t === "none") return rect;
  const m = new DOMMatrixReadOnly(t);
  return {
    top: rect.top - m.f,
    left: rect.left - m.e,
    bottom: rect.bottom - m.f,
    height: rect.height,
  };
}

function sample(): Sample[] {
  const out: Sample[] = [];
  for (const el of document.querySelectorAll<HTMLElement>(SELECTOR)) {
    const id = el.getAttribute(SHELL_ATTR);
    if (!id) continue;
    const rect = el.getBoundingClientRect();
    out.push({ el, id, rect, layout: layoutOf(el, rect) });
  }
  return out;
}

/** What `planRowMotion` needs to know about a row. A `Sample` is one. */
export interface RowSnapshot {
  id: string;
  /** Where the row is drawn. */
  rect: Pick<DOMRect, "top" | "left" | "bottom" | "height">;
  /** Where it sits in the layout, if a glide has it drawn elsewhere. */
  layout?: Pick<DOMRect, "top" | "left" | "bottom" | "height">;
  el: { isConnected: boolean };
}

export interface RowMotionPlan<T extends RowSnapshot> {
  /** On screen before, and gone from the DOM now. Each gets a fading copy. */
  departed: T[];
  /**
   * Same task, and its place in the layout changed. `dx`/`dy` take it from
   * where it was drawn back to where it was, so the glide starts there.
   */
  moved: { from: T; to: T; dx: number; dy: number }[];
  /** New on screen. */
  arrived: T[];
}

function onScreen(rect: RowSnapshot["rect"], viewportHeight: number): boolean {
  return rect.height > 0 && rect.bottom > 0 && rect.top < viewportHeight;
}

/**
 * Match the rows before a change with the rows after it, by task id.
 *
 * A task in two lists on one page is two rows with one id, so they pair up in
 * document order. Returns null when the change is too big to be an edit: more
 * than {@link MAX_GHOSTS} rows leaving, or most of a list replaced.
 */
export function planRowMotion<T extends RowSnapshot>(
  before: T[],
  after: T[],
  viewportHeight: number
): RowMotionPlan<T> | null {
  const beforeById = groupById(before);
  const afterById = groupById(after);

  const departed: T[] = [];
  const kept: { from: T; to: T }[] = [];
  const arrived: T[] = [];

  for (const [id, olds] of beforeById) {
    const news = afterById.get(id) ?? [];
    olds.forEach((old, i) => {
      const next = news[i];
      if (next) kept.push({ from: old, to: next });
      else if (!old.el.isConnected) departed.push(old);
    });
  }
  for (const [id, news] of afterById) {
    const olds = beforeById.get(id) ?? [];
    for (const n of news.slice(olds.length)) arrived.push(n);
  }

  const visibleDeparted = departed.filter((d) =>
    onScreen(d.rect, viewportHeight)
  );
  if (visibleDeparted.length > MAX_GHOSTS) return null;
  // Most of the list replaced is a different list, not an edit to this one. A
  // short list is exempt: one row of two leaving is half of it.
  if (before.length >= 4 && kept.length < before.length / 2) return null;

  const moved: RowMotionPlan<T>["moved"] = [];
  for (const { from, to } of kept) {
    const fromLayout = from.layout ?? from.rect;
    const toLayout = to.layout ?? to.rect;
    // A row whose place did not change is left alone, glide and all. Several
    // DOM changes land within one edit (the optimistic paint, the write, the
    // refresh, the fading copy going in), and restarting every glide on each
    // of them would cut the hold short and replay the movement.
    if (
      Math.abs(fromLayout.top - toLayout.top) < 0.5 &&
      Math.abs(fromLayout.left - toLayout.left) < 0.5
    ) {
      continue;
    }
    if (
      !onScreen(from.rect, viewportHeight) &&
      !onScreen(toLayout, viewportHeight)
    ) {
      continue;
    }
    moved.push({
      from,
      to,
      dx: from.rect.left - toLayout.left,
      dy: from.rect.top - toLayout.top,
    });
  }

  return {
    departed: visibleDeparted,
    moved,
    arrived: arrived.filter((a) => onScreen(a.layout ?? a.rect, viewportHeight)),
  };
}

function groupById<T extends RowSnapshot>(samples: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const s of samples) {
    const list = map.get(s.id);
    if (list) list.push(s);
    else map.set(s.id, [s]);
  }
  return map;
}


/** Put a detached row back on screen, exactly where it was, and fade it out. */
function ghost(before: Sample) {
  const el = before.el;
  // A copy must not be measured as a row, or the next frame would match it.
  el.removeAttribute(SHELL_ATTR);
  // Range selection reads the rows on screen from `data-task-row`, and a copy
  // that is fading out is not one of them.
  for (const inner of el.querySelectorAll("[data-task-row]")) {
    inner.removeAttribute("data-task-row");
  }
  el.setAttribute("aria-hidden", "true");
  el.setAttribute("inert", "");
  const { top, left, width, height } = before.rect;
  Object.assign(el.style, {
    position: "fixed",
    top: `${top}px`,
    left: `${left}px`,
    width: `${width}px`,
    height: `${height}px`,
    margin: "0",
    pointerEvents: "none",
    zIndex: GHOST_Z_INDEX,
  });
  document.body.appendChild(el);
  const fade = el.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: TASK_MOVE_FADE_MS,
    easing: "ease-out",
    fill: "forwards",
  });
  const remove = () => el.remove();
  fade.finished.then(remove, remove);
}

function glide(el: HTMLElement, dx: number, dy: number, delay: number) {
  // The new glide starts where the old one had the row drawn (`dx`/`dy` were
  // measured from there), so replacing it shows no jump.
  glides.get(el)?.cancel();
  const anim = el.animate(
    [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
    {
      duration: TASK_MOVE_COLLAPSE_MS,
      delay,
      easing: GLIDE_EASING,
      // Hold the old position through the delay, or the row would jump to its
      // new place for the length of the fade and then jump back.
      fill: "backwards",
    }
  );
  glides.set(el, anim);
}

function fadeIn(el: HTMLElement, delay: number) {
  el.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: TASK_MOVE_COLLAPSE_MS,
    delay,
    easing: "ease-out",
    fill: "backwards",
  });
}

/**
 * Animate from `before` to the layout that is in the DOM now.
 *
 * Runs inside a `requestAnimationFrame` callback, so the new layout has not
 * been painted yet: the inverted transforms are applied before the first frame
 * of it is drawn, and nothing flashes in its final place first.
 */
function play(before: Sample[]) {
  const after = sample();

  const plan = planRowMotion(before, after, window.innerHeight);
  if (!plan) return;
  const { departed: visibleDeparted, moved, arrived } = plan;

  for (const d of visibleDeparted) ghost(d);
  // The gap closes once the row has faded, as on mobile. With nothing leaving
  // there is no fade to wait for.
  const delay = visibleDeparted.length > 0 ? TASK_MOVE_FADE_MS : 0;

  for (const { to, dx, dy } of moved) glide(to.el, dx, dy, delay);
  for (const a of arrived) fadeIn(a.el, delay);
}

function tick() {
  frame = null;
  const path = window.location.pathname;
  if (dirty) {
    dirty = false;
    // A navigation is not an edit. Let the new page appear as it always has.
    if (path === lastPath) play(lastSample);
  }
  lastPath = path;
  lastSample = sample();
  if (stopping && openWatches === 0) {
    teardown();
    return;
  }
  frame = requestAnimationFrame(tick);
}

function teardown() {
  if (frame !== null) cancelAnimationFrame(frame);
  frame = null;
  observer?.disconnect();
  observer = null;
  if (maxTimer) clearTimeout(maxTimer);
  maxTimer = null;
  dirty = false;
  stopping = false;
  lastSample = [];
}

/**
 * Start watching the task rows. Call it before the write, so the first
 * measurement is the layout the user saw. Call the returned function once the
 * write has landed and the refresh that follows it has committed.
 *
 * Watches overlap: two writes in quick succession share one watcher, which
 * stops after the last one ends.
 */
export function beginRowMotion(): () => void {
  if (typeof window === "undefined" || prefersReducedMotion()) return () => {};
  if (typeof Element === "undefined" || !("animate" in Element.prototype)) {
    return () => {};
  }

  openWatches += 1;
  stopping = false;
  if (!observer) {
    lastSample = sample();
    lastPath = window.location.pathname;
    observer = new MutationObserver(() => {
      dirty = true;
    });
    // Attributes too: a class or style change can move rows without adding or
    // removing any element (a chip that wraps, a group that collapses).
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["class", "style"],
    });
    frame = requestAnimationFrame(tick);
  }
  if (maxTimer) clearTimeout(maxTimer);
  maxTimer = setTimeout(() => {
    openWatches = 0;
    teardown();
  }, MAX_WATCH_MS);

  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    openWatches = Math.max(0, openWatches - 1);
    // Stop on a later frame rather than now, so the frame that paints the
    // refresh is still compared against the one before it.
    if (openWatches === 0) stopping = true;
  };
}
