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
    stem: g(new T.CylinderGeometry(0.012, 0.016, 1, 4).translate(0, 0.5, 0)),
    disc: g(new T.CylinderGeometry(1, 1, 0.12, 9)),
    ball: g(new T.IcosahedronGeometry(1, 0)),
    ball1: g(new T.IcosahedronGeometry(1, 1)),
    leaf: g(new T.SphereGeometry(1, 5, 3)),
    cone: g(new T.ConeGeometry(1, 1, 6)),
    box: g(new T.BoxGeometry(1, 1, 1)),
    cyl6: g(new T.CylinderGeometry(1, 1, 1, 6)),
  };
  function mat(hex: number, extra?: THREE.MeshStandardMaterialParameters) {
    const key = hex.toString(16) + (extra ? JSON.stringify(Object.keys(extra)) : "");
    let m = materials.get(key);
    if (!m) {
      m = new T.MeshStandardMaterial({ color: hex, roughness: 1, metalness: 0, flatShading: true, ...extra });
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
