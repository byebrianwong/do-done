import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { CLOSEST, clampZoom, easeZoom, groundAt, minScale, NO_ZOOM, pinchStep, wheelFactor, zoomAbout, type ViewPoint, type Zoom } from "./zoom.js";

const SIZE = { rx: 7, rz: 5 };
const DIST = 20;
const VIEW = { width: 400, height: 300 };

/** A real camera, placed the way view.ts places it. `inset` is the covered part of the bottom. */
function cameraFor(zoom: Zoom, theta = 0.4, inset = 0) {
  const camera = new THREE.PerspectiveCamera(30, VIEW.width / VIEW.height, 1, 150);
  if (inset) camera.setViewOffset(VIEW.width, VIEW.height, 0, inset / 2, VIEW.width, VIEW.height);
  const target = new THREE.Vector3(zoom.x, 0, zoom.z);
  const d = DIST * zoom.scale;
  camera.position.set(target.x + d * Math.sin(theta) * Math.cos(0.92), d * Math.sin(0.92), target.z + d * Math.cos(theta) * Math.cos(0.92));
  camera.lookAt(target);
  return camera;
}

const ground = (zoom: Zoom, at: ViewPoint, inset = 0) => groundAt(THREE, cameraFor(zoom, 0.4, inset), at, VIEW)!;

describe("zoomAbout", () => {
  it.each([0, 80])("keeps the ground under the pointer still, with %i covered at the bottom", (inset) => {
    const at = { x: 270, y: 190 };
    const under = ground(NO_ZOOM, at, inset);
    const zoomed = zoomAbout(NO_ZOOM, 2, under, under, SIZE, DIST);
    expect(zoomed.scale).toBe(0.5);
    expect(zoomed.x).not.toBe(0);
    const after = ground(zoomed, at, inset);
    expect(after.x).toBeCloseTo(under.x);
    expect(after.z).toBeCloseTo(under.z);
  });

  it("moves the ground with the fingers when a pinch drifts", () => {
    const start = zoomAbout(NO_ZOOM, 3, { x: 0, z: 0 }, { x: 0, z: 0 }, SIZE, DIST);
    const from = { x: 200, y: 150 };
    const at = { x: 260, y: 130 };
    const grabbed = ground(start, from);
    const moved = zoomAbout(start, 1.2, grabbed, ground(start, at), SIZE, DIST);
    const after = ground(moved, at);
    expect(after.x).toBeCloseTo(grabbed.x);
    expect(after.z).toBeCloseTo(grabbed.z);
  });

  it("stops at the closest distance, and does not slide sideways once there", () => {
    const p = { x: 3, z: 1 };
    const close = zoomAbout(NO_ZOOM, 100, p, p, SIZE, DIST);
    expect(close.scale * DIST).toBeCloseTo(CLOSEST);
    const again = zoomAbout(close, 2, { x: 2, z: 1 }, { x: 2, z: 1 }, SIZE, DIST);
    expect(again.scale).toBeCloseTo(close.scale);
    expect(again.x).toBeCloseTo(close.x);
    expect(again.z).toBeCloseTo(close.z);
  });

  it("ends on the whole garden when zoomed all the way out, from anywhere", () => {
    const edge = { x: 6, z: -3 };
    const close = zoomAbout(NO_ZOOM, 4, edge, edge, SIZE, DIST);
    const out = zoomAbout(close, 0.01, { x: -5, z: 2 }, { x: -5, z: 2 }, SIZE, DIST);
    expect(out.scale).toBe(1);
    expect(out.x).toBeCloseTo(0);
    expect(out.z).toBeCloseTo(0);
  });
});

describe("clampZoom", () => {
  it("never lets the view leave the garden", () => {
    const z = clampZoom({ scale: 0.25, x: 100, z: 100 }, SIZE, DIST);
    expect(Math.hypot(z.x / SIZE.rx, z.z / SIZE.rz)).toBeLessThanOrEqual(0.75 + 1e-9);
  });

  it("does not zoom a garden the camera is already close to", () => {
    expect(minScale(3)).toBe(1);
  });
});

describe("easeZoom", () => {
  it("reaches the goal in well under a second and then stays there", () => {
    const goal = { scale: 0.3, x: 2, z: 1 };
    let now: Zoom = NO_ZOOM;
    for (let i = 0; i < 48; i++) now = easeZoom(now, goal, 16);
    expect(now).toBe(goal);
  });

  it("keeps the pointer's spot still on the way", () => {
    const at = { x: 300, y: 120 };
    const p = ground(NO_ZOOM, at);
    const half = easeZoom(NO_ZOOM, zoomAbout(NO_ZOOM, 2.5, p, p, SIZE, DIST), 60);
    expect(ground(half, at).x).toBeCloseTo(p.x);
    expect(ground(half, at).z).toBeCloseTo(p.z);
  });
});

describe("pinchStep", () => {
  it("reads the spread and the middle of two fingers", () => {
    const step = pinchStep([{ x: 0, y: 0 }, { x: 100, y: 0 }], [{ x: 0, y: 20 }, { x: 200, y: 20 }]);
    expect(step).toEqual({ factor: 2, from: { x: 50, y: 0 }, at: { x: 100, y: 20 } });
  });

  it("does nothing when the fingers started on one spot", () => {
    expect(pinchStep([{ x: 5, y: 5 }, { x: 5, y: 5 }], [{ x: 0, y: 0 }, { x: 90, y: 0 }]).factor).toBe(1);
  });
});

describe("wheelFactor", () => {
  it("zooms in when scrolled up and out when scrolled down", () => {
    expect(wheelFactor({ deltaY: -100, deltaMode: 0, ctrlKey: false })).toBeGreaterThan(1);
    expect(wheelFactor({ deltaY: 100, deltaMode: 0, ctrlKey: false })).toBeLessThan(1);
  });

  it("limits one large step", () => {
    expect(wheelFactor({ deltaY: -1000, deltaMode: 0, ctrlKey: true })).toBeLessThan(1.5);
  });
});
