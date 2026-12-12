import type * as THREE from "three";

/** The three.js module, handed in by the host so only one copy ever loads. */
export type Three = typeof THREE;

/**
 * Shared geometry and materials for one scene.
 *
 * Materials are shared by colour, so wilting can recolour every leaf of one
 * shade with a single change. Each remembers its own healthy colour.
 */
export interface Kit {
  T: Three;
  geo: {
    stem: THREE.BufferGeometry;
    disc: THREE.BufferGeometry;
    ball: THREE.BufferGeometry;
    ball1: THREE.BufferGeometry;
    leaf: THREE.BufferGeometry;
    cone: THREE.BufferGeometry;
    box: THREE.BufferGeometry;
    cyl6: THREE.BufferGeometry;
    tuft: THREE.BufferGeometry;
  };
  mat(hex: number, extra?: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial;
  mesh(geo: THREE.BufferGeometry, m: THREE.Material, cast?: boolean, receive?: boolean): THREE.Mesh;
  materials: Map<string, THREE.MeshStandardMaterial>;
  dispose(): void;
}

export function createKit(T: Three): Kit {
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  const owned: THREE.BufferGeometry[] = [];
  const g = <G extends THREE.BufferGeometry>(x: G): G => {
    owned.push(x);
    return x;
  };
  const geo = {
    stem: g(new T.CylinderGeometry(0.014, 0.018, 1, 6).translate(0, 0.5, 0)),
    disc: g(new T.CylinderGeometry(1, 1, 0.12, 16)),
    ball: g(new T.SphereGeometry(1, 10, 8)),
    ball1: g(new T.SphereGeometry(1, 16, 12)),
    leaf: g(new T.SphereGeometry(1, 10, 6)),
    cone: g(new T.ConeGeometry(1, 1, 12)),
    box: g(new T.BoxGeometry(1, 1, 1)),
    cyl6: g(new T.CylinderGeometry(1, 1, 1, 6)),
    tuft: g(tuftGeometry(T)),
  };
  function mat(hex: number, extra?: THREE.MeshStandardMaterialParameters) {
    const key = hex.toString(16) + (extra ? JSON.stringify(Object.keys(extra)) : "");
    let m = materials.get(key);
    if (!m) {
      m = new T.MeshStandardMaterial({ color: hex, roughness: 1, metalness: 0, ...extra });
      m.userData.base = new T.Color(hex);
      materials.set(key, m);
    }
    return m;
  }
  function mesh(geometry: THREE.BufferGeometry, m: THREE.Material, cast = true, receive = true) {
    const o = new T.Mesh(geometry, m);
    o.castShadow = cast;
    o.receiveShadow = receive;
    return o;
  }
  return {
    T,
    geo,
    mat,
    mesh,
    materials,
    dispose() {
      owned.forEach((x) => x.dispose());
      materials.forEach((m) => m.dispose());
      materials.clear();
    },
  };
}

/**
 * A tuft of grass, one unit tall: three short, wide blades with round tips,
 * curving outward from one root.
 *
 * Grass used to be three-sided cones with flat shading, which read as spikes.
 * These blades are flat strips with a rounded end. Each blade is drawn from
 * both sides with its normals tilted up, so the light falls evenly on it and
 * no side turns dark. A vertex colour darkens the base and lightens the tip;
 * three.js multiplies it with a mesh's material colour or instance colour.
 *
 * About 70 triangles, so a few thousand of them in one instanced mesh is
 * still cheap on a phone.
 */
export function tuftGeometry(T: Three, blades = 3): THREE.BufferGeometry {
  // Rows from root to tip, as a fraction of the height. More rows near the
  // tip, where the outline curves.
  const rows = [0, 0.3, 0.55, 0.7, 0.82, 0.91, 0.97, 1];
  const round = 0.5; // the tip's curve starts here
  const halfWidth = (t: number) => {
    const w = 0.2 * (1 - 0.15 * t);
    if (t <= round) return w;
    const u = (t - round) / (1 - round);
    return w * Math.sqrt(Math.max(0, 1 - u * u));
  };
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  for (let b = 0; b < blades; b++) {
    const a = (b / blades) * Math.PI * 2 + 0.4;
    const out = { x: Math.cos(a), z: Math.sin(a) };
    const side = { x: -out.z, z: out.x };
    const h = b === 0 ? 1 : 0.8;
    const lean = b === 0 ? 0.25 : 0.45;
    const n = new T.Vector3(out.x * 0.45, 1, out.z * 0.45).normalize();
    const start = pos.length / 3;
    for (const t of rows) {
      // The blade curves outward more towards its tip.
      const cx = out.x * lean * t * t * h, cz = out.z * lean * t * t * h, y = t * h;
      const w = halfWidth(t) * h;
      const shade = 0.72 + 0.4 * t;
      const pts = w > 0 ? [-w, w] : [0];
      for (const o of pts) {
        pos.push(cx + side.x * o, y, cz + side.z * o);
        nor.push(n.x, n.y, n.z);
        col.push(shade, shade, shade);
      }
    }
    // Rows of two vertices, then the single tip vertex.
    const full = rows.length - 1;
    for (let r = 0; r < full; r++) {
      const i = start + r * 2;
      if (r < full - 1) {
        idx.push(i, i + 1, i + 3, i, i + 3, i + 2);
        idx.push(i, i + 3, i + 1, i, i + 2, i + 3);
      } else {
        const tip = i + 2;
        idx.push(i, i + 1, tip, i, tip, i + 1);
      }
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new T.Float32BufferAttribute(nor, 3));
  geo.setAttribute("color", new T.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  return geo;
}

/** Place and scale an object in one call. */
export function at<O extends THREE.Object3D>(o: O, x: number, y: number, z: number, sx?: number, sy?: number, sz?: number): O {
  o.position.set(x, y, z);
  if (sx !== undefined) o.scale.set(sx, sy ?? sx, sz ?? sx);
  return o;
}

/** A small seeded generator, so each plant's look is stable between renders. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
