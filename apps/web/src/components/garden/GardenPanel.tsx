"use client";

import { useEffect, useMemo, useState } from "react";
import {
  CHERRY_STAGE_NAMES,
  buildGarden,
  dayDiff,
  gardenSeed,
  todayLocalISO,
  type GardenState,
} from "@do-done/shared";
import { getClientGarden } from "@/lib/supabase/garden-client";
import { GARDEN_MAY_HAVE_GROWN_EVENT } from "@/lib/garden-events";
import { GardenCanvas } from "./GardenCanvas";

type Load = { status: "loading" } | { status: "error" } | { status: "ready"; days: string[]; userId: string };

/** The days worked, or null if they couldn't be read. */
async function readDays(): Promise<Load | null> {
  try {
    const { api, userId } = await getClientGarden();
    const { data, error } = await api.days();
    if (error || !userId) return null;
    return { status: "ready", days: data, userId };
  } catch {
    return null;
  }
}

/**
 * The garden column on the right of the app, where Pip used to live.
 *
 * Reads the days worked once on mount and again when the tab comes back into
 * view. When a task is finished here, today is added straight away: the
 * database records the same day, so there is nothing to wait for.
 */
export function GardenPanel({ className, onHide }: { className?: string; onHide?: () => void }) {
  const [load, setLoad] = useState<Load>({ status: "loading" });

  useEffect(() => {
    let alive = true;
    // A failed read keeps whatever was already showing. Only a first read
    // that fails says so, and never as an empty garden.
    const read = () =>
      readDays().then((next) => {
        if (!alive) return;
        setLoad((prev) => (next ? next : prev.status === "ready" ? prev : { status: "error" }));
      });
    void read();
    const onVisible = () => {
      if (document.visibilityState === "visible") void read();
    };
    const onGrew = () =>
      setLoad((prev) => {
        if (prev.status !== "ready") return prev;
        const today = todayLocalISO();
        return prev.days.includes(today) ? prev : { ...prev, days: [...prev.days, today] };
      });
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(GARDEN_MAY_HAVE_GROWN_EVENT, onGrew);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(GARDEN_MAY_HAVE_GROWN_EVENT, onGrew);
    };
  }, []);

  const state = useMemo(
    () =>
      load.status === "ready"
        ? buildGarden({ days: load.days, today: todayLocalISO(), seed: gardenSeed(load.userId) })
        : null,
    [load]
  );

  return (
    <aside
      aria-label="Garden"
      className={`dd-scroll hidden self-start sticky top-0 h-dvh shrink-0 flex-col overflow-y-auto bg-white dark:bg-neutral-950 xl:flex ${className ?? ""}`}
      style={{ width: 320 }}
    >
      <GardenPanelView state={state} failed={load.status === "error"} onHide={onHide} />
    </aside>
  );
}

/** The panel's contents, without data loading. Stories render this directly. */
export function GardenPanelView({
  state,
  failed = false,
  onHide,
  today = todayLocalISO(),
}: {
  state: GardenState | null;
  failed?: boolean;
  onHide?: () => void;
  today?: string;
}) {
  const [unsupported, setUnsupported] = useState(false);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between px-4 pb-2 pt-4">
        <h2 className="text-[13px] font-semibold text-neutral-900 dark:text-neutral-100">Garden</h2>
        {onHide ? (
          <button
            type="button"
            onClick={onHide}
            title="Hide the garden (P)"
            aria-label="Hide the garden"
            className="rounded-md p-1.5 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
          >
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-4 w-4" aria-hidden>
              <path d="M8 5l5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        ) : null}
      </div>

      <div className="relative mx-3 h-[380px] shrink-0 overflow-hidden rounded-xl border border-neutral-200 dark:border-neutral-800">
        {state && !unsupported ? (
          <GardenCanvas state={state} className="absolute inset-0" onUnsupported={() => setUnsupported(true)} />
        ) : (
          <div className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-neutral-500" style={{ background: "#e8efe2" }}>
            {failed
              ? "Couldn't load your garden. It's still there; this is a reading problem."
              : unsupported
                ? "This browser can't draw the garden in 3D."
                : null}
          </div>
        )}
      </div>

      <div className="px-4 pb-5 pt-3 text-sm">
        {state ? <GardenCaption state={state} today={today} /> : failed ? null : <div className="h-10" />}
      </div>
    </div>
  );
}

function GardenCaption({ state, today }: { state: GardenState; today: string }) {
  if (state.daysWorked === 0) {
    return <p className="m-0 text-neutral-600 dark:text-neutral-400">Finish a task to plant the first seed.</p>;
  }
  const since = state.lastWorked ? dayDiff(state.lastWorked, today) : 0;
  const last = since <= 0 ? "You finished something today." : since === 1 ? "Last finished task: yesterday." : `Last finished task: ${since} days ago.`;
  const wiltWord = ["", "drooping", "closed up", "asleep"][state.wiltLevel];
  return (
    <div className="space-y-1.5">
      <p className="m-0 font-semibold text-neutral-900 dark:text-neutral-100">
        {state.daysWorked} {state.daysWorked === 1 ? "day" : "days"} worked
      </p>
      <p className="m-0 text-neutral-600 dark:text-neutral-400">{last}</p>
      {state.recovering ? (
        <p className="m-0 text-neutral-600 dark:text-neutral-400">It&apos;s coming back. One more day with a finished task restores it.</p>
      ) : state.wiltLevel > 0 ? (
        <p className="m-0 text-amber-700 dark:text-amber-400">It&apos;s {wiltWord}. Finishing a task brings it halfway back.</p>
      ) : (
        <p className="m-0 text-neutral-500">The cherry tree is {CHERRY_STAGE_NAMES[state.cherryStage]}.</p>
      )}
    </div>
  );
}
