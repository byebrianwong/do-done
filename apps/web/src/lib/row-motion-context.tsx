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
import { beginRowMotion } from "@/lib/row-motion";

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
}

const RowMotionContext = createContext<RowMotion | null>(null);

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

  const refresh = useCallback(
    (onSettled?: () => void) => {
      if (onSettled) waiting.current.push(onSettled);
      startTransition(() => router.refresh());
    },
    [router]
  );

  useEffect(() => {
    if (isPending) return;
    const settled = waiting.current;
    waiting.current = [];
    for (const fn of settled) fn();
  }, [isPending]);

  const value = useMemo<RowMotion>(
    () => ({ begin: beginRowMotion, refresh }),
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
      refresh: (onSettled) => {
        startTransition(() => router.refresh());
        onSettled?.();
      },
    }),
    [router]
  );
  return ctx ?? fallback;
}
