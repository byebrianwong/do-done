"use client";

import { useEffect, useRef, useState } from "react";
import type { GardenState } from "@do-done/shared";
import type { GardenView, ViewPoint, ZoomLimits } from "@do-done/garden-3d";
import { GardenZoomButtons } from "./GardenZoomButtons";

const REDUCE_MOTION = "(prefers-reduced-motion: reduce)";

/**
 * The most pixels to draw per frame. A full window on a high-density laptop
 * screen is over 7 million, and the grass makes each of them cost more. Past
 * this the canvas is drawn a little smaller and scaled up, which the soft
 * shapes hide. The panel is far below it.
 */
const MAX_PIXELS = 4_000_000;

function sizeOf(host: HTMLElement) {
  const width = Math.max(1, host.clientWidth);
  const height = Math.max(1, host.clientHeight);
  const ratio = Math.min(2, window.devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (width * height)));
  return { width, height, ratio };
}

/** Safari's own event for a trackpad pinch. TypeScript's DOM types don't have it. */
type SafariGestureEvent = UIEvent & { scale: number; clientX: number; clientY: number };

/**
 * Draws a GardenState in 3D.
 *
 * three.js and the renderer are loaded with a dynamic import inside the
 * effect, so they arrive in their own chunk and only when a garden is on
 * screen. The server never touches WebGL.
 *
 * The animation loop runs only while the canvas is on screen, and not at all
 * under Reduce Motion: then each change draws one still frame.
 *
 * Drag to turn, and pinch, scroll or press the buttons to zoom. In the panel a
 * plain scroll still scrolls the panel, so there the wheel zooms only with Ctrl
 * held, which is also how browsers report a trackpad pinch. Zen mode has
 * nothing to scroll, so there every scroll zooms.
 */
export function GardenCanvas({
  state,
  className,
  zen = false,
  onUnsupported,
}: {
  state: GardenState;
  className?: string;
  /** Zen mode: fit the whole garden and drift slowly. See `setZen` in the renderer. */
  zen?: boolean;
  /** Called when the browser can't create a WebGL context. */
  onUnsupported?: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<GardenView | null>(null);
  const stateRef = useRef(state);
  const zenRef = useRef(zen);
  const [ready, setReady] = useState(false);
  const [limits, setLimits] = useState<ZoomLimits>({ canZoomIn: true, canZoomOut: false });
  stateRef.current = state;
  zenRef.current = zen;

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;
    let disposed = false;
    let raf = 0;
    let visible = true;
    const reduceQuery = window.matchMedia(REDUCE_MOTION);
    const cleanups: Array<() => void> = [];

    void (async () => {
      const [THREE, { createGardenView, pinchStep, wheelFactor }] = await Promise.all([import("three"), import("@do-done/garden-3d")]);
      if (disposed) return;
      let view: GardenView;
      const size = sizeOf(host);
      try {
        view = createGardenView(THREE, stateRef.current, {
          canvas,
          width: size.width,
          height: size.height,
          pixelRatio: size.ratio,
          reduceMotion: reduceQuery.matches,
          onZoomLimits: setLimits,
        });
      } catch {
        onUnsupported?.();
        return;
      }
      viewRef.current = view;
      const fit = () => {
        const { width, height, ratio } = sizeOf(host);
        view.resize(width, height, ratio);
      };
      fit();
      if (zenRef.current) view.setZen(true, false);
      setReady(true);

      const loop = (t: number) => {
        if (disposed || !visible || reduceQuery.matches) return;
        view.frame(t);
        raf = requestAnimationFrame(loop);
      };
      const start = () => {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(loop);
      };
      start();
      // Turning Reduce Motion on stops the loop by itself. Turning it off has
      // to start it again.
      reduceQuery.addEventListener("change", start);

      const ro = new ResizeObserver(fit);
      ro.observe(host);
      const io = new IntersectionObserver((entries) => {
        visible = entries[entries.length - 1].isIntersecting;
        if (visible) start();
      });
      io.observe(host);

      const pointIn = (e: { clientX: number; clientY: number }): ViewPoint => {
        const box = canvas.getBoundingClientRect();
        return { x: e.clientX - box.left, y: e.clientY - box.top };
      };

      // One pointer turns the garden and two zoom it. In the panel touch-action
      // is pan-y, so a vertical swipe still scrolls it on a touch screen. Zen
      // mode has nothing to scroll.
      const pointers = new Map<number, ViewPoint>();
      const down = (e: PointerEvent) => {
        if (pointers.size >= 2) return;
        pointers.set(e.pointerId, pointIn(e));
        canvas.setPointerCapture(e.pointerId);
      };
      const move = (e: PointerEvent) => {
        const was = pointers.get(e.pointerId);
        if (!was) return;
        const now = pointIn(e);
        const other = [...pointers].find(([id]) => id !== e.pointerId)?.[1];
        pointers.set(e.pointerId, now);
        if (other) {
          const { factor, from, at } = pinchStep([was, other], [now, other]);
          view.zoomBy(factor, { from, at });
        } else {
          view.rotateBy(now.x - was.x, now.y - was.y);
        }
      };
      const up = (e: PointerEvent) => pointers.delete(e.pointerId);
      const reset = () => view.resetView();
      const wheel = (e: WheelEvent) => {
        if (!zenRef.current && !e.ctrlKey) return;
        // Without this a pinch would zoom the whole page.
        e.preventDefault();
        view.zoomBy(wheelFactor(e), { at: pointIn(e), animate: !reduceQuery.matches });
      };
      // Safari on a Mac reports a trackpad pinch with events of its own, not as
      // a wheel event. Safari on an iPad sends these as well as the pointer
      // events, which have already been handled.
      let gestureScale = 1;
      const gesture = (event: Event) => {
        const e = event as SafariGestureEvent;
        e.preventDefault();
        if (e.type === "gesturechange" && pointers.size === 0) view.zoomBy(e.scale / gestureScale, { at: pointIn(e) });
        gestureScale = e.scale;
      };
      canvas.addEventListener("pointerdown", down);
      canvas.addEventListener("pointermove", move);
      canvas.addEventListener("pointerup", up);
      canvas.addEventListener("pointercancel", up);
      // React and the browser treat wheel listeners as passive by default, and
      // a passive one can't stop the page from zooming.
      canvas.addEventListener("wheel", wheel, { passive: false });
      canvas.addEventListener("gesturestart", gesture);
      canvas.addEventListener("gesturechange", gesture);
      canvas.addEventListener("dblclick", reset);
      cleanups.push(() => {
        ro.disconnect();
        io.disconnect();
        reduceQuery.removeEventListener("change", start);
        canvas.removeEventListener("pointerdown", down);
        canvas.removeEventListener("pointermove", move);
        canvas.removeEventListener("pointerup", up);
        canvas.removeEventListener("pointercancel", up);
        canvas.removeEventListener("wheel", wheel);
        canvas.removeEventListener("gesturestart", gesture);
        canvas.removeEventListener("gesturechange", gesture);
        canvas.removeEventListener("dblclick", reset);
      });
    })();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      cleanups.forEach((c) => c());
      viewRef.current?.dispose();
      viewRef.current = null;
    };
    // The view is created once; state changes go through setState below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    viewRef.current?.setState(state);
  }, [state]);

  useEffect(() => {
    // Only entering eases. Leaving puts the garden straight back in its panel,
    // and shows all of it: a close-up from a full window makes little sense at
    // the panel's size.
    if (!zen) viewRef.current?.resetZoom();
    viewRef.current?.setZen(zen, zen && !window.matchMedia(REDUCE_MOTION).matches);
  }, [zen]);

  const zoom = (factor: number) =>
    viewRef.current?.zoomBy(factor, { animate: !window.matchMedia(REDUCE_MOTION).matches });

  return (
    <div ref={hostRef} className={`group/garden ${className ?? "relative"}`} style={{ background: "#e8efe2" }}>
      <canvas
        ref={canvasRef}
        className="absolute inset-0 h-full w-full cursor-grab active:cursor-grabbing"
        style={{ touchAction: zen ? "none" : "pan-y" }}
        role="img"
        aria-label={describeForScreenReader(state)}
      />
      {ready ? <GardenZoomButtons {...limits} quiet={!zen} onZoom={zoom} /> : null}
      {!ready ? <div className="dd-skeleton absolute inset-0" aria-hidden /> : null}
    </div>
  );
}

function describeForScreenReader(s: GardenState): string {
  if (s.daysWorked === 0) return "An empty patch of ground, waiting for its first seed.";
  const n = s.plants.length;
  return `A garden on a block of earth: a cherry tree and ${n} other plant${n === 1 ? "" : "s"}.`;
}
