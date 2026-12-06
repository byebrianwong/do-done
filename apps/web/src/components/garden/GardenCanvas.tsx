"use client";

import { useEffect, useRef, useState } from "react";
import type { GardenState } from "@do-done/shared";
import type { GardenView } from "@do-done/garden-3d";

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
  onUnsupported,
}: {
  state: GardenState;
  className?: string;
  /** Called when the browser can't create a WebGL context. */
  onUnsupported?: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<GardenView | null>(null);
  const stateRef = useRef(state);
  const [ready, setReady] = useState(false);
  stateRef.current = state;

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;
    let disposed = false;
    let raf = 0;
    let visible = true;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const cleanups: Array<() => void> = [];

    void (async () => {
      const [THREE, { createGardenView }] = await Promise.all([import("three"), import("@do-done/garden-3d")]);
      if (disposed) return;
      let view: GardenView;
      try {
        view = createGardenView(THREE, stateRef.current, {
          canvas,
          width: Math.max(1, host.clientWidth),
          height: Math.max(1, host.clientHeight),
          pixelRatio: Math.min(2, window.devicePixelRatio || 1),
          reduceMotion: reduce,
        });
      } catch {
        onUnsupported?.();
        return;
      }
      viewRef.current = view;
      view.resize(Math.max(1, host.clientWidth), Math.max(1, host.clientHeight));
      setReady(true);

      const loop = (t: number) => {
        if (disposed || !visible || reduce) return;
        view.frame(t);
        raf = requestAnimationFrame(loop);
      };
      if (!reduce) raf = requestAnimationFrame(loop);

      const ro = new ResizeObserver(() => view.resize(Math.max(1, host.clientWidth), Math.max(1, host.clientHeight)));
      ro.observe(host);
      const io = new IntersectionObserver(([entry]) => {
        const was = visible;
        visible = entry.isIntersecting;
        if (visible && !was && !reduce) raf = requestAnimationFrame(loop);
      });
      io.observe(host);

      // Drag to turn. touch-action stays pan-y so a vertical swipe still
      // scrolls the panel on a touch screen.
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

  return (
    <div ref={hostRef} className={className ?? "relative"} style={{ background: "#e8efe2" }}>
      <canvas
        ref={canvasRef}
        className="absolute inset-0 h-full w-full cursor-grab active:cursor-grabbing"
        style={{ touchAction: "pan-y" }}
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
