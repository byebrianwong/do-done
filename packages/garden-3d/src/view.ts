import type * as THREE from "three";
import type { GardenState } from "@do-done/shared";
import { at, createKit, rng, type Kit, type Three } from "./kit.js";
import { buildCherry, buildPlant } from "./plants.js";
import { driftAngle, ease, fovFor, gardenDistance, ZEN_MS } from "./camera.js";
import { clampZoom, easeZoom, groundAt, minScale, NO_ZOOM, zoomAbout, type ViewPoint, type Zoom } from "./zoom.js";

export interface GardenViewOptions {
  /** A real canvas on web. On React Native, a stand-in object with width and height. */
  canvas?: HTMLCanvasElement | OffscreenCanvas | object;
  /** An existing GL context, from expo-gl on the phone. */
  context?: WebGLRenderingContext | WebGL2RenderingContext;
  width: number;
  height: number;
  pixelRatio?: number;
  /** Draw one still frame per change instead of animating. */
  reduceMotion?: boolean;
  /** Keep the last frame readable, so snapshot() works on web. */
  preserveDrawingBuffer?: boolean;
  /** Called after every frame is drawn. expo-gl needs gl.endFrameEXP() here. */
  onFrame?: () => void;
  /** Turn shadows off on slow devices. */
  shadows?: boolean;
  /**
   * Whether setState, resize and the camera calls draw a frame themselves. Default
   * true. False leaves every draw to frame() and render(), for a host that
   * has to space its frames out.
   */
  autoDraw?: boolean;
  /** Called when zooming in or out becomes possible or stops being possible. It starts at in only. */
  onZoomLimits?: (limits: ZoomLimits) => void;
}

export interface ZoomLimits {
  canZoomIn: boolean;
  canZoomOut: boolean;
}

export interface GardenView {
  setState(state: GardenState): void;
  /** pixelRatio keeps its last value when left out. */
  resize(width: number, height: number, pixelRatio?: number): void;
  /**
   * Zen mode: fit the whole garden in view and let the camera drift slowly
   * from side to side. With `animate` the camera eases there over the next
   * frames; without it, or under Reduce Motion, it lands at once.
   */
  setZen(on: boolean, animate: boolean): void;
  /**
   * How much of the bottom of the view is covered, in the units resize() takes.
   * The garden is centred in the rest. Zen mode ignores it.
   */
  setBottomInset(inset: number): void;
  /** Turn the camera. dx and dy are in pixels of drag. */
  rotateBy(dx: number, dy: number): void;
  /**
   * Zoom in (a factor above 1) or out. `at` is the point of the view that stays
   * still, in the units resize() takes, and is the middle when left out. `from`
   * is where that point was before: a pinch passes it so the garden follows the
   * fingers. With `animate` the next frames ease there, so it needs a running
   * loop. Without it, or under Reduce Motion, the zoom lands at once.
   */
  zoomBy(factor: number, opts?: { at?: ViewPoint; from?: ViewPoint; animate?: boolean }): void;
  /** Back to the whole garden, keeping the angle. */
  resetZoom(): void;
  /** Back to the starting angle and the whole garden. */
  resetView(): void;
  /** Advance animation to a time in milliseconds and draw. */
  frame(timeMs: number): void;
  /** Draw once without advancing animation. */
  render(): void;
  /** A PNG data URL of the current frame (web, with preserveDrawingBuffer). */
  snapshot(): string | null;
  dispose(): void;
}

/** The mist the meadow fades into. Also the scene background. */
export const GARDEN_FOG = 0xe8efe2;

const DEFAULT_PHI = 0.92;

/**
 * The garden as a 3D scene: a block of grass with soil sides, sitting in a
 * meadow that fades into mist, lit by a low sun with soft shadows.
 *
 * Everything is rebuilt from a GardenState. The view never decides what
 * grows; it only draws what the engine in @do-done/shared worked out.
 */
export function createGardenView(T: Three, initial: GardenState, opts: GardenViewOptions): GardenView {
  const renderer = new T.WebGLRenderer({
    canvas: opts.canvas as HTMLCanvasElement | undefined,
    context: opts.context as WebGL2RenderingContext | undefined,
    antialias: true,
    preserveDrawingBuffer: !!opts.preserveDrawingBuffer,
  });
  renderer.setPixelRatio(opts.pixelRatio ?? 1);
  renderer.setSize(opts.width, opts.height, false);
  const shadows = opts.shadows !== false;
  renderer.shadowMap.enabled = shadows;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  // Colours in this file are picked as they should appear on screen, the way
  // the art test drew them. Colour management would convert every hex value
  // and shift the palette. The garden is the only three.js scene in the app,
  // so switching it off globally affects nothing else.
  T.ColorManagement.enabled = false;
  renderer.outputColorSpace = T.LinearSRGBColorSpace;

  const scene = new T.Scene();
  scene.background = new T.Color(GARDEN_FOG);
  scene.fog = new T.Fog(GARDEN_FOG, 19, 31);

  // near is 1, not 0.1: mobile GPUs often have a 16-bit depth buffer, and a
  // near plane that close leaves too little precision for the far meadow.
  const camera = new T.PerspectiveCamera(30, opts.width / opts.height, 1, 150);
  // dist and home are the view that fits the garden. `zoom` is applied on top
  // of them in place(), so a change of size or zen mode keeps the zoom.
  const view = { theta: 0, phi: DEFAULT_PHI, dist: 20, home: new T.Vector3(0, 0, 0.3) };
  const target = new T.Vector3();

  const hemi = new T.HemisphereLight(0xfff4dc, 0x4f6f3c, 1.55);
  scene.add(hemi);
  const sun = new T.DirectionalLight(0xfff0d6, 2.45);
  sun.position.set(-7, 13, 6);
  sun.castShadow = shadows;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.02;
  scene.add(sun);
  scene.add(sun.target);

  const kit = createKit(T);
  const grassTop = grassMaterial(T);
  grassTop.userData.base = new T.Color(0xffffff);
  kit.materials.set("grassTop", grassTop);

  // On phones three.js shadow maps fail (expo-gl reports INVALID_OPERATION
  // and draws nothing), so the phone turns them off and every plant gets a
  // soft round shadow drawn on the lawn instead.
  const blob = new T.MeshBasicMaterial({ color: 0x1d3a14, transparent: true, opacity: 0.22, depthWrite: false });
  const blobGeo = new T.CircleGeometry(1, 20).rotateX(-Math.PI / 2);
  blob.userData.geo = blobGeo;

  let world = new T.Group();
  scene.add(world);
  let anim = emptyAnim();
  let state = initial;
  let size = { rx: 1, rz: 1 };
  // 0 is the normal view and 1 is zen mode. `now` moves toward `target`.
  const zen = { now: 0, target: 0, driftMs: 0 };
  const zoom: { now: Zoom; goal: Zoom } = { now: NO_ZOOM, goal: NO_ZOOM };
  let limits: ZoomLimits = { canZoomIn: true, canZoomOut: false };
  let bottomInset = 0;
  let lastFrame: number | null = null;
  const pixels = { width: opts.width, height: opts.height };

  function build(s: GardenState) {
    disposeTree(world, kit);
    scene.remove(world);
    world = new T.Group();
    scene.add(world);
    anim = emptyAnim();
    state = s;

    const { rx, rz } = padClearing(s.clearing);
    buildGround(T, kit, world, grassTop, rx, rz, s.seed);

    const cherry = buildCherry(kit, s.cherryStage);
    world.add(cherry.group);
    anim.blossoms = cherry.blossoms;
    anim.cherryTop = cherry.top;
    anim.cherryStage = s.cherryStage;

    for (const p of s.plants) {
      const b = buildPlant(kit, p);
      world.add(b.group);
      anim.heads.push(...b.heads);
      if (!shadows) world.add(blobShadow(T, blob, b.group.position.x, b.group.position.z, blobSize(p.species, p.stage)));
    }
    if (!shadows && s.cherryStage >= 0) world.add(blobShadow(T, blob, 0.15, 0.1, s.cherryStage >= 3 ? 0.35 + s.cherryStage * 0.12 : 0.3));

    buildWiltExtras(T, kit, world, anim, rx, rz, s.seed);
    if (s.cherryStage >= 5) buildPetals(T, kit, world, anim, cherry.top);
    if (s.daysWorked >= 7) {
      anim.flies.push(butterfly(T, kit, world, 0xf7d36a, 0xf2b544, { cx: rx * 0.25, cz: -rz * 0.35, r: Math.min(1.4, rx * 0.25), h: 0.9, sp: 0.35 }));
    }
    if (s.daysWorked >= 30) {
      anim.flies.push(butterfly(T, kit, world, 0xcfe3ff, 0xa9c6f2, { cx: -rx * 0.45, cz: rz * 0.2, r: 1, h: 0.7, sp: -0.28 }));
    }

    size = { rx, rz };
    view.home.set(0, 0, rz * 0.06);
    frameGarden();
    const sc = sun.shadow.camera;
    const reach = Math.max(rx, rz) + 2;
    sc.left = -reach; sc.right = reach; sc.top = reach; sc.bottom = -reach; sc.near = 1; sc.far = 60;
    sc.updateProjectionMatrix();

    applyWilt(s.wilt);
  }

  /** Set the camera's distance, its centre and the fog, for how far into zen mode it is. */
  function frameGarden() {
    const k = ease(zen.now);
    const near = gardenDistance(size, camera.aspect, false);
    view.dist = near + (gardenDistance(size, camera.aspect, true) - near) * k;
    // The limits depend on the distance and the garden's size, and both can
    // change under a zoomed view.
    setZoom(clampZoom(zoom.now, size, view.dist), clampZoom(zoom.goal, size, view.dist));
    const fog = scene.fog as THREE.Fog;
    fog.near = view.dist * 0.9;
    fog.far = view.dist * 1.55;
    const shift = (bottomInset * (1 - k)) / 2;
    if (shift > 0) camera.setViewOffset(pixels.width, pixels.height, 0, shift, pixels.width, pixels.height);
    else if (camera.view) camera.clearViewOffset();
  }

  function applyWilt(w: number) {
    const grey = new T.Color(0x9a9a86);
    kit.materials.forEach((m) => {
      const base = m.userData.base as THREE.Color | undefined;
      if (!base) return;
      m.color.copy(base).lerp(grey, base.getHex() === 0xffffff ? w * 0.28 : w * 0.34);
      if (m.map) m.color.lerp(new T.Color(0xd8d2b4), w * 0.3);
    });
    anim.weeds.forEach((o) => (o.visible = w >= 0.15));
    anim.fallen.forEach((o, i) => (o.visible = w >= 0.5 || (w >= 0.15 && i % 4 === 0)));
    anim.blossoms.forEach((o) => (o.visible = w < 0.5));
    anim.flies.forEach((o, i) => (o.visible = w === 0 || (w < 0.5 && i === 0)));
    anim.petals.forEach((o) => (o.visible = w === 0 && !opts.reduceMotion));
    sun.intensity = 2.45 - w * 0.75;
    anim.wilt = w;
  }

  function setZoom(now: Zoom, goal: Zoom) {
    zoom.now = now;
    zoom.goal = goal;
    const next = { canZoomIn: goal.scale > minScale(view.dist) + 0.001, canZoomOut: goal.scale < 0.999 };
    if (next.canZoomIn === limits.canZoomIn && next.canZoomOut === limits.canZoomOut) return;
    limits = next;
    opts.onZoomLimits?.(next);
  }

  function place(z: Zoom = zoom.now) {
    const dist = view.dist * z.scale;
    target.set(view.home.x + z.x, view.home.y, view.home.z + z.z);
    const theta = view.theta + driftAngle(zen.driftMs) * ease(zen.now);
    camera.position.set(
      target.x + dist * Math.sin(theta) * Math.cos(view.phi),
      target.y + dist * Math.sin(view.phi),
      target.z + dist * Math.cos(theta) * Math.cos(view.phi)
    );
    camera.lookAt(target);
  }

  /** Move the camera on by one frame, for zen mode and for an animated zoom. Only frame() calls this, so it never runs under Reduce Motion. */
  function stepCamera(t: number) {
    // Capped, so coming back to a paused garden doesn't jump ahead.
    const dt = lastFrame === null ? 0 : Math.min(100, Math.max(0, t - lastFrame));
    lastFrame = t;
    if (zoom.now !== zoom.goal) setZoom(easeZoom(zoom.now, zoom.goal, dt), zoom.goal);
    if (zen.now !== zen.target) {
      const change = dt / ZEN_MS;
      zen.now = zen.target > zen.now ? Math.min(1, zen.now + change) : Math.max(0, zen.now - change);
      frameGarden();
    }
    // Back at the normal view the drift has faded to nothing, so the next
    // visit starts again from the middle.
    zen.driftMs = zen.now === 0 ? 0 : zen.driftMs + dt;
  }

  function step(t: number) {
    const s = t / 1000;
    const still = !!opts.reduceMotion;
    const droop = anim.wilt * 1.25;
    for (const h of anim.heads) {
      const sway = still ? 0 : Math.sin(s * 1.6 + h.userData.phase) * 0.08;
      h.rotation.z = droop * h.userData.droop + sway;
      const inner = h.children[0];
      if (inner) inner.scale.y = inner.scale.x * (anim.wilt >= 0.6 ? 0.6 : 1);
    }
    for (const f of anim.flies) {
      const p = f.userData.path;
      const a = s * p.sp;
      f.position.set(p.cx + Math.cos(a) * p.r, p.h + Math.sin(s * 2.1) * 0.12, p.cz + Math.sin(a * 1.3) * p.r * 0.7);
      f.rotation.y = -a + (p.sp > 0 ? 0 : Math.PI);
      const flap = still ? 0.4 : Math.sin(s * 22) * 0.9;
      f.userData.wl.rotation.z = flap;
      f.userData.wr.rotation.z = -flap;
    }
    for (const p of anim.petals) {
      const k = (p.userData.t + s * 0.09) % 1;
      p.position.set(p.userData.ox + k * 0.6, p.userData.top - k * anim.cherryTop, p.userData.oz + Math.sin(k * 9) * 0.12);
      p.rotation.set(k * 7, k * 5, 0);
    }
  }

  function draw() {
    place();
    renderer.render(scene, camera);
    opts.onFrame?.();
  }

  function changed() {
    if (opts.autoDraw !== false) draw();
  }

  build(initial);
  step(0);

  return {
    setState(next) {
      build(next);
      step(0);
      changed();
    },
    resize(width, height, pixelRatio) {
      if (pixelRatio !== undefined) renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width, height, false);
      pixels.width = width;
      pixels.height = height;
      camera.aspect = width / height;
      camera.fov = fovFor(camera.aspect);
      camera.updateProjectionMatrix();
      frameGarden();
      changed();
    },
    setZen(on, animate) {
      zen.target = on ? 1 : 0;
      if (!animate || opts.reduceMotion) {
        zen.now = zen.target;
        if (!on) zen.driftMs = 0;
        frameGarden();
      }
      changed();
    },
    setBottomInset(inset) {
      bottomInset = Math.max(0, inset);
      frameGarden();
      changed();
    },
    rotateBy(dx, dy) {
      view.theta -= dx * 0.008;
      view.phi = Math.max(0.5, Math.min(1.3, view.phi + dy * 0.004));
      changed();
    },
    zoomBy(factor, { at, from, animate = false } = {}) {
      // Measured from where the last zoom is heading, not from a frame on the
      // way there, so quick turns of the wheel add up to the same spot.
      place(zoom.goal);
      const ground = (p: ViewPoint | undefined) => {
        const g = p && groundAt(T, camera, p, pixels);
        return g ? { x: g.x - view.home.x, z: g.z - view.home.z } : { x: zoom.goal.x, z: zoom.goal.z };
      };
      const still = ground(at);
      const goal = zoomAbout(zoom.goal, factor, from ? ground(from) : still, still, size, view.dist);
      const eased = animate && !opts.reduceMotion;
      setZoom(eased ? zoom.now : goal, goal);
      if (!eased) changed();
    },
    resetZoom() {
      setZoom(NO_ZOOM, NO_ZOOM);
      changed();
    },
    resetView() {
      view.theta = 0;
      view.phi = DEFAULT_PHI;
      setZoom(NO_ZOOM, NO_ZOOM);
      changed();
    },
    frame(t) {
      stepCamera(t);
      step(t);
      draw();
    },
    render: draw,
    snapshot() {
      draw();
      const c = renderer.domElement as HTMLCanvasElement;
      return typeof c.toDataURL === "function" ? c.toDataURL("image/png") : null;
    },
    dispose() {
      disposeTree(world, kit);
      kit.dispose();
      grassTop.map?.dispose();
      blob.dispose();
      blobGeo.dispose();
      renderer.dispose();
    },
  };
}

interface Anim {
  heads: THREE.Group[];
  blossoms: THREE.Object3D[];
  weeds: THREE.Object3D[];
  fallen: THREE.Object3D[];
  flies: THREE.Group[];
  petals: THREE.Mesh[];
  cherryTop: number;
  cherryStage: number;
  wilt: number;
}

function emptyAnim(): Anim {
  return { heads: [], blossoms: [], weeds: [], fallen: [], flies: [], petals: [], cherryTop: 0, cherryStage: -1, wilt: 0 };
}

/** The block is a little wider than the clearing, so plants never sit on its edge. */
function padClearing(c: { rx: number; rz: number }) {
  return { rx: c.rx + 0.9, rz: c.rz + 0.75 };
}

function grassMaterial(T: Three): THREE.MeshStandardMaterial {
  // A soft checker with flecks, like the tile grid in farming games. Drawn
  // into a DataTexture rather than a canvas, so it also works on the phone.
  const N = 128;
  const data = new Uint8Array(N * N * 4);
  const r = rng(4);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dark = (x < N / 2) === (y < N / 2);
      let c = dark ? [0x86, 0xbb, 0x56] : [0x8f, 0xc3, 0x5e];
      const fleck = r();
      if (fleck < 0.035) c = [0x74, 0xaa, 0x48];
      else if (fleck < 0.07) c = [0xa8, 0xd2, 0x76];
      const i = (y * N + x) * 4;
      data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
    }
  }
  const tex = new T.DataTexture(data, N, N);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.repeat.set(0.5, 0.5);
  tex.magFilter = T.NearestFilter;
  tex.needsUpdate = true;
  return new T.MeshStandardMaterial({ map: tex, roughness: 1, metalness: 0 });
}

function buildGround(T: Three, k: Kit, world: THREE.Group, grassTop: THREE.Material, rx: number, rz: number, seed: number) {
  const r = rng(seed ^ 0x51ed);
  // A smooth, wavy outline. The waves' phases come from the seed, so each
  // garden has its own shape. There is no per-point noise: that left kinks
  // and made the edge look jagged.
  const N = 128;
  const p1 = r() * 6.28, p2 = r() * 6.28;
  const shape = new T.Shape();
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const f = 1 + Math.sin(a * 3 + p1) * 0.05 + Math.sin(a * 5 + p2) * 0.02;
    const x = Math.cos(a) * rx * f, y = -Math.sin(a) * rz * f;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  const H = 0.55;
  const block = new T.ExtrudeGeometry(shape, { depth: H, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.1, bevelSegments: 4, curveSegments: 4 });
  block.rotateX(-Math.PI / 2);
  block.translate(0, -H - 0.08, 0);
  const soil = k.mat(0x8a6040);
  const b = new T.Mesh(block, [grassTop, soil]);
  b.receiveShadow = true;
  world.add(b);
  const lipGeo = new T.ExtrudeGeometry(shape, { depth: 0.1, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.13, bevelSegments: 4, curveSegments: 4 });
  lipGeo.rotateX(-Math.PI / 2);
  lipGeo.translate(0, -0.1, 0);
  const lip = new T.Mesh(lipGeo, [grassTop, k.mat(0x6aa448)]);
  lip.receiveShadow = true;
  world.add(lip);
  const strata = new T.Mesh(block.clone().scale(1.004, 0.35, 1.004).translate(0, -0.42, 0), [k.mat(0x6e4a30), k.mat(0x6e4a30)]);
  world.add(strata);

  // A grid of small triangles, not one big disc. The iOS simulator's software
  // GL sometimes drops a triangle that crosses the edge of the screen, which
  // shows as a pale wedge. Small triangles don't stop that, but they keep the
  // gap to a sliver. Whether a real phone does it is not known.
  const meadow = k.mesh(new T.PlaneGeometry(120, 120, 60, 60).rotateX(-Math.PI / 2), k.mat(0x5d9a48), false, true);
  meadow.position.y = -0.7;
  world.add(meadow);

  const inside = (x: number, z: number, m: number) => (x / (rx - m)) ** 2 + (z / (rz - m)) ** 2 < 1;
  const area = Math.PI * rx * rz;
  const far = Math.max(rx, rz) * 2.6 + 8;
  // The meadow around the block. Fewer and softer than the lawn's tufts, so
  // it reads as a soft field rather than a bed of spikes.
  field(T, world, Math.round(700 + area * 8), (q) => {
    const a = q() * Math.PI * 2, d = Math.max(rx, rz) * 0.9 + q() * far;
    const x = Math.cos(a) * d * 1.1, z = Math.sin(a) * d;
    return inside(x, z, -0.35) ? null : [x, -0.7, z];
  }, 0.32, 0.36, [0x6fae52, 0x78b65a, 0x68a64c, 0x80bc5e], seed, k);
  // Tufts scattered on the lawn, kept clear of the cherry tree.
  field(T, world, Math.round(area * 3), (q) => {
    const x = (q() - 0.5) * rx * 2, z = (q() - 0.5) * rz * 2;
    return inside(x, z, 0.35) && Math.abs(x) + Math.abs(z) > 1.2 ? [x, 0, z] : null;
  }, 0.15, 0.2, [0x9ccc6a, 0xa6d474, 0x92c462], seed + 1, k);
  // A fringe round the lawn's edge.
  field(T, world, Math.round((rx + rz) * 18), (q) => {
    const a = q() * Math.PI * 2, f = 0.9 + q() * 0.1;
    return [Math.cos(a) * rx * f, 0, Math.sin(a) * rz * f];
  }, 0.24, 0.27, [0x86c05e, 0x7bb556, 0x92c866], seed + 2, k);
}

/** Lots of grass tufts as one instanced mesh. h is the height, w the width scale. */
function field(
  T: Three,
  world: THREE.Group,
  count: number,
  place: (r: () => number) => [number, number, number] | null,
  h: number,
  w: number,
  colors: number[],
  seed: number,
  k: Kit
) {
  if (count <= 0) return;
  const material = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 1, vertexColors: true });
  material.userData.base = new T.Color(0xffffff);
  // Registered with the kit so wilting dulls the grass with everything else.
  // The key is per field, so a rebuild replaces the entry instead of piling up.
  k.materials.set(`field-${seed}`, material);
  const im = new T.InstancedMesh(k.geo.tuft, material, count);
  im.userData.ownMaterial = true;
  const d = new T.Object3D();
  const col = new T.Color();
  const r = rng(seed + count);
  let n = 0;
  for (let tries = 0; n < count && tries < count * 8; tries++) {
    const p = place(r);
    if (!p) continue;
    d.position.set(p[0], p[1], p[2]);
    d.rotation.set((r() - 0.5) * 0.25, r() * Math.PI * 2, (r() - 0.5) * 0.25);
    const s = 0.75 + r() * 0.5;
    d.scale.set(s * w, s * h * (0.85 + r() * 0.3), s * w);
    d.updateMatrix();
    im.setMatrixAt(n, d.matrix);
    col.set(colors[Math.floor(r() * colors.length)]);
    im.setColorAt(n, col);
    n++;
  }
  im.count = n;
  im.receiveShadow = true;
  world.add(im);
}

/** Dandelions and fallen leaves that only show while the garden wilts. */
function buildWiltExtras(T: Three, k: Kit, world: THREE.Group, anim: Anim, rx: number, rz: number, seed: number) {
  const r = rng(seed ^ 0xabc);
  const weeds = Math.round(4 + rx * rz * 0.25);
  for (let i = 0; i < weeds; i++) {
    const a = r() * Math.PI * 2, d = 0.3 + r() * 0.55;
    const g = new T.Group();
    for (let j = 0; j < 5; j++) {
      const lf = k.mesh(k.geo.leaf, k.mat(j % 2 ? 0x7b9a3a : 0x6b8a30));
      const pv = new T.Group();
      pv.rotation.y = j * 1.26 + r();
      at(lf, 0.1, 0.02, 0, 0.12, 0.012, 0.035);
      pv.add(lf);
      g.add(pv);
    }
    g.add(at(k.mesh(k.geo.stem, k.mat(0x6b8a30), false), 0, 0, 0, 1, 0.22, 1));
    g.add(at(k.mesh(k.geo.ball1, k.mat(0xf2e86a)), 0, 0.23, 0, 0.045));
    g.position.set(Math.cos(a) * rx * d, 0, Math.sin(a) * rz * d);
    g.visible = false;
    world.add(g);
    anim.weeds.push(g);
  }
  const leaves = Math.round(10 + rx * rz * 0.6);
  for (let i = 0; i < leaves; i++) {
    const a = r() * 6.28, d = r() * 0.85;
    const lf = k.mesh(k.geo.leaf, k.mat([0xc8873a, 0xd9a043, 0xb8743a][i % 3]), false);
    at(lf, Math.cos(a) * rx * d, 0.012, Math.sin(a) * rz * d, 0.07, 0.008, 0.035);
    lf.rotation.y = r() * 3;
    lf.visible = false;
    world.add(lf);
    anim.fallen.push(lf);
  }
}

function buildPetals(T: Three, k: Kit, world: THREE.Group, anim: Anim, top: number) {
  const geo = new T.PlaneGeometry(0.06, 0.04);
  for (let i = 0; i < 6; i++) {
    const p = k.mesh(geo, k.mat(0xf6b5c8, { side: T.DoubleSide }), false, false);
    p.userData.t = i / 6;
    p.userData.ox = (i - 3) * 0.12;
    p.userData.oz = 0;
    p.userData.top = top;
    world.add(p);
    anim.petals.push(p);
  }
}

function butterfly(
  T: Three,
  k: Kit,
  world: THREE.Group,
  c1: number,
  c2: number,
  path: { cx: number; cz: number; r: number; h: number; sp: number }
): THREE.Group {
  const g = new T.Group();
  const wl = new T.Group(), wr = new T.Group();
  [wl, wr].forEach((w, i) => {
    const s = i ? 1 : -1;
    w.add(at(k.mesh(k.geo.leaf, k.mat(c1, { side: T.DoubleSide }), false), s * 0.07, 0, -0.02, 0.07, 0.006, 0.055));
    w.add(at(k.mesh(k.geo.leaf, k.mat(c2, { side: T.DoubleSide }), false), s * 0.05, 0, 0.05, 0.045, 0.006, 0.04));
    g.add(w);
  });
  g.add(at(k.mesh(k.geo.box, k.mat(0x4a3a2a), false), 0, 0, 0, 0.02, 0.02, 0.12));
  g.userData = { wl, wr, path };
  world.add(g);
  return g;
}

function blobShadow(T: Three, m: THREE.MeshBasicMaterial, x: number, z: number, r: number): THREE.Mesh {
  const mesh = new T.Mesh(m.userData.geo as THREE.BufferGeometry, m);
  mesh.position.set(x + r * 0.15, 0.012, z + r * 0.1);
  mesh.scale.set(r, 1, r * 0.8);
  mesh.renderOrder = 1;
  mesh.userData.sharedGeometry = true;
  return mesh;
}

function blobSize(species: string, stage: number): number {
  if (species === "bush") return 0.25 + stage * 0.12;
  if (species === "fern") return 0.2 + stage * 0.08;
  if (species === "rock") return 0.25;
  if (species === "grass" || species === "clover") return 0.12 + stage * 0.04;
  return 0.1 + stage * 0.04;
}

/** Free everything built for one state, except the kit's shared geometry and materials. */
function disposeTree(root: THREE.Object3D, k: Kit) {
  const shared = new Set<THREE.BufferGeometry>(Object.values(k.geo));
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry && !shared.has(m.geometry) && !m.userData?.sharedGeometry) m.geometry.dispose();
    if (m.userData?.ownMaterial) (m.material as THREE.Material).dispose();
  });
}

