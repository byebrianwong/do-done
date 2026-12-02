"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useTransition,
} from "react";
import { useRouter } from "next/navigation";
import { beginRowMotion, dimTaskRows } from "@/lib/row-motion";

export interface RowMotion {
  /**
   * Start watching the rows. Call before the optimistic update and the write,
   * so the first measurement is what the user was looking at.
   */
  begin: () => () => void;
  /**
   * Refresh the route, and call `onSettled` once the refreshed rows are in the
   * DOM. Pass it the function `begin` returned.
   */
  refresh: (onSettled?: () => void) => void;
  /**
   * Dim the rows of one task until the watch stops. Call after `begin`, for an
   * edit made somewhere other than the row itself.
   */
  dim: (taskId: string) => void;
}

const RowMotionContext = createContext<RowMotion | null>(null);

/** How long a refresh may stay in flight before the next one stops waiting. */
const REFRESH_STUCK_MS = 10_000;

/**
 * Owns the refresh that follows an edit, so the row watcher knows when to stop.
 *
 * The watcher has to keep running until the refreshed list has committed. The
 * component that made the edit cannot be the one to say so: it is often the
 * row that is leaving, and an unmounted row never sees its transition end.
 * This provider sits above every list, so its transition outlives them.
 */
export function RowMotionProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const waiting = useRef<(() => void)[]>([]);
  // One refresh at a time. Two that overlap while a history traversal is
  // settling make Next fall back to a full page load, back onto the URL the
  // first one started from. Closing the task editor does exactly that: it
  // pops its `?task=` entry and refreshes, and the save it flushes on the way
  // out refreshes again.
  const inFlight = useRef(false);
  const again = useRef(false);
  const stuck = useRef<ReturnType<typeof setTimeout> | null>(null);

  const start = useCallback(() => {
    inFlight.current = true;
    // A transition that never reports pending would otherwise hold every
    // later refresh forever.
    if (stuck.current) clearTimeout(stuck.current);
    stuck.current = setTimeout(() => {
      inFlight.current = false;
    }, REFRESH_STUCK_MS);
    startTransition(() => router.refresh());
  }, [router]);

  const refresh = useCallback(
    (onSettled?: () => void) => {
      if (onSettled) waiting.current.push(onSettled);
      if (inFlight.current) {
        // The one in flight may have read the server before this write
        // landed, so run one more after it. Further asks share that one.
        again.current = true;
        return;
      }
      start();
    },
    [start]
  );

  useEffect(() => {
    if (isPending) return;
    if (stuck.current) clearTimeout(stuck.current);
    stuck.current = null;
    inFlight.current = false;
    if (again.current) {
      again.current = false;
      start();
      return;
    }
    const settled = waiting.current;
    waiting.current = [];
    for (const fn of settled) fn();
  }, [isPending, start]);

  const value = useMemo<RowMotion>(
    () => ({ begin: beginRowMotion, refresh, dim: dimTaskRows }),
    [refresh]
  );

  return (
    <RowMotionContext.Provider value={value}>
      {children}
    </RowMotionContext.Provider>
  );
}

/**
 * The provider's motion, or a plain refresh where there is none (Storybook,
 * component tests). Without the provider nothing animates; the edit still
 * lands and the list still refreshes.
 */
export function useRowMotion(): RowMotion {
  const ctx = useContext(RowMotionContext);
  const router = useRouter();
  const [, startTransition] = useTransition();
  const fallback = useMemo<RowMotion>(
    () => ({
      begin: () => () => {},
      dim: () => {},
      refresh: (onSettled) => {
        startTransition(() => router.refresh());
        onSettled?.();
      },
    }),
    [router]
  );
  return ctx ?? fallback;
}
