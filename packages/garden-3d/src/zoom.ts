import type * as THREE from "three";
import type { GardenSize } from "./camera.js";
import type { Three } from "./kit.js";

/** A point on the ground, in the garden's own units. */
export interface GroundPoint {
  x: number;
  z: number;
}

/** A point on the view, measured from its top left corner in the units resize() takes. */
export interface ViewPoint {
  x: number;
  y: number;
}

/**
 * Where the camera is, relative to the view that fits the garden.
 *
 * `scale` is the share of that view's distance: 1 is the whole garden, 0.5 is
 * half as far away. `x` and `z` are how far the middle of the view has moved
 * from the middle of the garden.
 */
export interface Zoom {
  scale: number;
  x: number;
  z: number;
}

/** The view that fits the garden. */
export const NO_ZOOM: Readonly<Zoom> = { scale: 1, x: 0, z: 0 };

/**
 * The closest the camera gets, in garden units. One flower then fills about a
 * quarter of the view. Much closer and it would sit inside the cherry tree,
 * which grows to about 3 units.
 */
export const CLOSEST = 4;

/** How fast an animated zoom closes in on its goal. Most of the move takes about a quarter of a second. */
const ZOOM_EASE_MS = 90;

/** The smallest scale for a camera that stands `dist` away when not zoomed. */
export function minScale(dist: number): number {
  return Math.min(1, CLOSEST / dist);
}

/**
 * Keep a zoom inside its limits.
 *
 * The view may move only as far as zooming in has made room for. At scale 1
 * that is nowhere, so zooming all the way out always ends on the whole garden.
 */
export function clampZoom(zoom: Zoom, size: GardenSize, dist: number): Zoom {
  const scale = Math.max(minScale(dist), Math.min(1, zoom.scale));
  const room = 1 - scale;
  const far = room > 0 ? Math.hypot(zoom.x / (size.rx * room), zoom.z / (size.rz * room)) : Infinity;
  const k = far > 1 ? 1 / far : 1;
  return { scale, x: zoom.x * k, z: zoom.z * k };
}

/**
 * Zoom by `factor` (above 1 is closer), so the ground that was at `from` ends
 * up where `at` is now. With the two the same, that spot stays still on screen.
 * When they differ the view also moves, which is how a pinch pans.
 *
 * Both points are relative to the middle of the garden.
 */
export function zoomAbout(zoom: Zoom, factor: number, from: GroundPoint, at: GroundPoint, size: GardenSize, dist: number): Zoom {
  const scale = Math.max(minScale(dist), Math.min(1, zoom.scale / factor));
  const ratio = scale / zoom.scale;
  return clampZoom({ scale, x: from.x + (zoom.x - at.x) * ratio, z: from.z + (zoom.z - at.z) * ratio }, size, dist);
}

/**
 * One frame of an animated zoom. Every part moves by the same share of what
 * is left, so the spot being zoomed into stays still on the way too.
 */
export function easeZoom(now: Zoom, goal: Zoom, dt: number): Zoom {
  const k = 1 - Math.exp(-dt / ZOOM_EASE_MS);
  const next = {
    scale: now.scale + (goal.scale - now.scale) * k,
    x: now.x + (goal.x - now.x) * k,
    z: now.z + (goal.z - now.z) * k,
  };
  const left = Math.abs(goal.scale - next.scale) + Math.hypot(goal.x - next.x, goal.z - next.z) * 0.1;
  return left < 0.0005 ? goal : next;
}

/** The ground under a point of the view, or null if the point looks past the horizon. */
export function groundAt(T: Three, camera: THREE.PerspectiveCamera, at: ViewPoint, view: { width: number; height: number }): GroundPoint | null {
  camera.updateMatrixWorld();
  const ray = new T.Vector3((at.x / view.width) * 2 - 1, 1 - (at.y / view.height) * 2, 0.5).unproject(camera).sub(camera.position);
  if (ray.y >= 0) return null;
  const k = -camera.position.y / ray.y;
  return { x: camera.position.x + ray.x * k, z: camera.position.z + ray.z * k };
}

/** What two fingers did between one move and the next. Pass it to the view's zoomBy. */
export function pinchStep(before: readonly [ViewPoint, ViewPoint], now: readonly [ViewPoint, ViewPoint]): { factor: number; from: ViewPoint; at: ViewPoint } {
  const spread = ([a, b]: readonly [ViewPoint, ViewPoint]) => Math.hypot(a.x - b.x, a.y - b.y);
  const middle = ([a, b]: readonly [ViewPoint, ViewPoint]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const was = spread(before);
  return { factor: was > 0 ? Math.max(spread(now), 1) / was : 1, from: middle(before), at: middle(now) };
}

/**
 * How much one wheel event zooms.
 *
 * Browsers report a trackpad pinch as a wheel event with Ctrl held, in much
 * smaller steps than a scroll, so it counts for more. The limit is for a mouse
 * wheel turned with Ctrl held, whose steps are large.
 */
export function wheelFactor(e: { deltaY: number; deltaMode: number; ctrlKey: boolean }): number {
  const px = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
  const amount = -px * (e.ctrlKey ? 0.01 : 0.002);
  return Math.exp(Math.max(-0.35, Math.min(0.35, amount)));
}
