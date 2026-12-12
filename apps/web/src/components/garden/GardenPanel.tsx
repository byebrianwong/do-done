"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  buildGarden,
  gardenCaption,
  gardenSeed,
  todayLocalISO,
  type GardenState,
} from "@do-done/shared";
import { getClientGarden } from "@/lib/supabase/garden-client";
import { GARDEN_MAY_HAVE_GROWN_EVENT } from "@/lib/garden-events";
import { GardenCanvas } from "./GardenCanvas";
import { GardenZen } from "./GardenZen";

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
  const [zen, setZen] = useState(false);
  const expandRef = useRef<HTMLButtonElement>(null);
  const drawable = !!state && !unsupported;

  const closeZen = () => {
    setZen(false);
    // The dialog hands focus back by itself, but only to what had it before.
    // Safari doesn't focus a button on click, so name the button here. It runs
    // after the commit, because the page is inert until the dialog has closed.
    requestAnimationFrame(() => expandRef.current?.focus());
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <GardenPanelHeader
        expandRef={expandRef}
        onExpand={drawable ? () => setZen(true) : undefined}
        onHide={onHide}
      />

      <div className="relative mx-3 h-[380px] shrink-0 overflow-hidden rounded-xl border border-neutral-200 dark:border-neutral-800">
        {drawable ? (
          <MovableGarden state={state} zen={zen} today={today} onCloseZen={closeZen} onUnsupported={() => setUnsupported(true)} />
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

/** The panel's title bar. `onExpand` is left out while there is no garden to expand. */
export function GardenPanelHeader({
  expandRef,
  onExpand,
  onHide,
}: {
  expandRef?: React.Ref<HTMLButtonElement>;
  onExpand?: () => void;
  onHide?: () => void;
}) {
  return (
    <div className="flex items-center gap-1 px-4 pb-2 pt-4">
      <h2 className="mr-auto text-[13px] font-semibold text-neutral-900 dark:text-neutral-100">Garden</h2>
      {onExpand ? (
        <button
          ref={expandRef}
          type="button"
          onClick={onExpand}
          aria-label="Expand the garden"
          title="Fill the window with the garden"
          className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
        >
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-3.5 w-3.5" aria-hidden>
            <path d="M12 3.5h4.5V8M16.5 3.5 11.5 8.5M8 16.5H3.5V12M3.5 16.5l5-5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Expand
        </button>
      ) : null}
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
  );
}

/**
 * One garden canvas that moves between the panel and zen mode.
 *
 * The canvas is rendered into a div of its own, and that div is moved to
 * whichever place is showing. Two canvases would mean two WebGL contexts
 * drawing the same garden. Moving one also keeps the angle the user turned it
 * to, and skips building the scene again.
 */
function MovableGarden({
  state,
  zen,
  today,
  onCloseZen,
  onUnsupported,
}: {
  state: GardenState;
  zen: boolean;
  today: string;
  onCloseZen: () => void;
  onUnsupported: () => void;
}) {
  const panelSlot = useRef<HTMLDivElement>(null);
  const zenSlot = useRef<HTMLDivElement>(null);
  // Null on the server, which has no document and never draws the garden.
  const [box] = useState(() => {
    if (typeof document === "undefined") return null;
    const el = document.createElement("div");
    el.className = "absolute inset-0";
    return el;
  });

  useLayoutEffect(() => {
    const slot = zen ? zenSlot.current : panelSlot.current;
    if (box && slot) slot.appendChild(box);
  }, [box, zen]);

  return (
    <>
      <div ref={panelSlot} className="absolute inset-0" style={{ background: "#e8efe2" }} />
      {box ? createPortal(<GardenCanvas state={state} zen={zen} className="absolute inset-0" onUnsupported={onUnsupported} />, box) : null}
      {zen ? <GardenZen slotRef={zenSlot} caption={gardenCaption(state, today).title} onClose={onCloseZen} /> : null}
    </>
  );
}

function GardenCaption({ state, today }: { state: GardenState; today: string }) {
  const c = gardenCaption(state, today);
  if (!c.last) return <p className="m-0 text-neutral-600 dark:text-neutral-400">{c.title}</p>;
  return (
    <div className="space-y-1.5">
      <p className="m-0 font-semibold text-neutral-900 dark:text-neutral-100">{c.title}</p>
      <p className="m-0 text-neutral-600 dark:text-neutral-400">{c.last}</p>
      {c.note ? (
        <p className={`m-0 ${c.wilting ? "text-amber-700 dark:text-amber-400" : "text-neutral-500"}`}>{c.note}</p>
      ) : null}
    </div>
  );
}
