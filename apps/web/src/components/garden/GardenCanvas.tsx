"use client";

import { useEffect, useRef, useState } from "react";
import type { GardenState } from "@do-done/shared";
import type { GardenView } from "@do-done/garden-3d";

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

/**
 * Draws a GardenState in 3D.
 *
 * three.js and the renderer are loaded with a dynamic import inside the
 * effect, so they arrive in their own chunk and only when a garden is on
 * screen. The server never touches WebGL.
 *
 * The animation loop runs only while the canvas is on screen, and not at all
 * under Reduce Motion: then each change draws one still frame.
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
      const [THREE, { createGardenView }] = await Promise.all([import("three"), import("@do-done/garden-3d")]);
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

      // Drag to turn. In the panel touch-action is pan-y, so a vertical swipe
      // still scrolls it on a touch screen. Zen mode has nothing to scroll.
      let drag: { x: number; y: number } | null = null;
      const down = (e: PointerEvent) => {
        drag = { x: e.clientX, y: e.clientY };
        canvas.setPointerCapture(e.pointerId);
      };
      const move = (e: PointerEvent) => {
        if (!drag) return;
        view.rotateBy(e.clientX - drag.x, e.clientY - drag.y);
        drag = { x: e.clientX, y: e.clientY };
      };
      const up = () => (drag = null);
      const reset = () => view.resetView();
      canvas.addEventListener("pointerdown", down);
      canvas.addEventListener("pointermove", move);
      canvas.addEventListener("pointerup", up);
      canvas.addEventListener("pointercancel", up);
      canvas.addEventListener("dblclick", reset);
      cleanups.push(() => {
        ro.disconnect();
        io.disconnect();
        reduceQuery.removeEventListener("change", start);
        canvas.removeEventListener("pointerdown", down);
        canvas.removeEventListener("pointermove", move);
        canvas.removeEventListener("pointerup", up);
        canvas.removeEventListener("pointercancel", up);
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
    // Only entering eases. Leaving puts the garden straight back in its panel.
    viewRef.current?.setZen(zen, zen && !window.matchMedia(REDUCE_MOTION).matches);
  }, [zen]);

  return (
    <div ref={hostRef} className={className ?? "relative"} style={{ background: "#e8efe2" }}>
      <canvas
        ref={canvasRef}
        className="absolute inset-0 h-full w-full cursor-grab active:cursor-grabbing"
        style={{ touchAction: zen ? "none" : "pan-y" }}
        role="img"
        aria-label={describeForScreenReader(state)}
      />
      {!ready ? <div className="dd-skeleton absolute inset-0" aria-hidden /> : null}
    </div>
  );
}

function describeForScreenReader(s: GardenState): string {
  if (s.daysWorked === 0) return "An empty patch of ground, waiting for its first seed.";
  const n = s.plants.length;
  return `A garden on a block of earth: a cherry tree and ${n} other plant${n === 1 ? "" : "s"}.`;
}
