import type * as THREE from "three";
import type { GardenPlant, GardenSpecies } from "@do-done/shared";
import { at, hash, rng, type Kit } from "./kit.js";

/**
 * One builder per species. Each takes the plant's growth stage and returns
 * its meshes, plus the flower heads (so wilting can droop them and the wind
 * can sway them).
 *
 * Stage 0 is a sprout for everything that grows. A flower opens at stage 2
 * and adds stems at stage 3. Shapes are simple and round on purpose: smooth
 * balls, round petals and soft tufts, so the garden reads as cute rather than
 * sharp. A 3D artist's models would replace these builders one by one without
 * touching anything else.
 */

export interface Built {
  group: THREE.Group;
  heads: THREE.Group[];
}

type FlowerKind = "daisy" | "poppy" | "cosmos" | "marigold" | "tulip" | "bluebell";

const FLOWER_KINDS = new Set<GardenSpecies>(["daisy", "poppy", "cosmos", "marigold", "tulip", "bluebell"]);

export function buildPlant(k: Kit, p: GardenPlant): Built {
  const r = rng(hash(p.id));
  const group = new k.T.Group();
  const heads: THREE.Group[] = [];
  // Off-centre inside its tile, so a garden doesn't read as a grid.
  group.position.set(p.x + (r() - 0.5) * 0.5, 0, p.z + (r() - 0.5) * 0.5);
  group.rotation.y = r() * Math.PI * 2;

  if (FLOWER_KINDS.has(p.species)) flower(k, group, heads, p.species as FlowerKind, p.stage, r);
  else if (p.species === "grass") grass(k, group, p.stage, r);
  else if (p.species === "clover") clover(k, group, p.stage, r);
  else if (p.species === "fern") fern(k, group, p.stage, r);
  else if (p.species === "bush") bush(k, group, p.stage, r);
  else if (p.species === "rock") rock(k, group, r);
  return { group, heads };
}

function sprout(k: Kit, g: THREE.Group, s: number) {
  const a = k.mesh(k.geo.leaf, k.mat(0x6aaa4c));
  at(a, 0.04 * s, 0.05 * s, 0, 0.07 * s, 0.015 * s, 0.035 * s);
  a.rotation.z = 0.6;
  const b = k.mesh(k.geo.leaf, k.mat(0x5c9e44));
  at(b, -0.04 * s, 0.05 * s, 0, 0.07 * s, 0.015 * s, 0.035 * s);
  b.rotation.z = -0.6;
  g.add(a, b, at(k.mesh(k.geo.stem, k.mat(0x4f8a3c), false), 0, 0, 0, 1, 0.06 * s, 1));
}

function head(k: Kit, type: FlowerKind, open: boolean): THREE.Group {
  const T = k.T;
  const g = new T.Group();
  if (!open) {
    const bud = { daisy: 0xf1f0e8, poppy: 0x9fb84d, cosmos: 0xf3b0c8, marigold: 0xf2a33a, tulip: 0xf2729a, bluebell: 0x8fa0e6 }[type];
    g.add(at(k.mesh(k.geo.ball1, k.mat(bud)), 0, 0.02, 0, 0.03, 0.045, 0.03));
    return g;
  }
  if (type === "daisy") petals(k, g, 8, 0xffffff, 0.058, 0.032, 0.035, 0xf4b93b, 0.024);
  else if (type === "cosmos") petals(k, g, 6, 0xf08bb0, 0.062, 0.036, 0.04, 0xf5c542, 0.022);
  else if (type === "poppy") {
    // Five round petals cupped upward round a dark centre.
    for (let i = 0; i < 5; i++) {
      const pv = new T.Group();
      pv.rotation.y = (i / 5) * Math.PI * 2;
      const pt = at(k.mesh(k.geo.leaf, k.mat(0xe2533f)), 0.04, 0.03, 0, 0.045, 0.012, 0.042);
      pt.rotation.z = 0.7;
      pv.add(pt);
      g.add(pv);
    }
    g.add(at(k.mesh(k.geo.ball, k.mat(0x3a2a2e)), 0, 0.025, 0, 0.022));
  } else if (type === "marigold") {
    g.add(at(k.mesh(k.geo.ball1, k.mat(0xf08a1c)), 0, 0.02, 0, 0.07, 0.05, 0.07));
    g.add(at(k.mesh(k.geo.ball1, k.mat(0xf9b233)), 0, 0.05, 0, 0.045, 0.035, 0.045));
  } else if (type === "tulip") {
    // Three petals leaning in to make a closed cup.
    for (let i = 0; i < 3; i++) {
      const pv = new T.Group();
      pv.rotation.y = (i / 3) * Math.PI * 2;
      const pt = at(k.mesh(k.geo.leaf, k.mat(i === 1 ? 0xf58aaa : 0xf2729a)), 0.022, 0.05, 0, 0.03, 0.06, 0.035);
      pt.rotation.z = -0.25;
      pv.add(pt);
      g.add(pv);
    }
  } else {
    // Bluebell: little round bells hanging from the tip.
    for (let i = 0; i < 3; i++) {
      g.add(at(k.mesh(k.geo.ball1, k.mat(i === 1 ? 0x8197ea : 0x6f86e0)), 0.04 * (i - 1), -0.025 - i * 0.02, 0.02 * (i % 2), 0.028, 0.032, 0.028));
    }
  }
  return g;
}

/** A ring of round petals with a domed centre, for daisies and cosmos. */
function petals(k: Kit, g: THREE.Group, n: number, colour: number, out: number, len: number, wide: number, centre: number, cr: number) {
  for (let i = 0; i < n; i++) {
    const pv = new k.T.Group();
    pv.rotation.y = (i / n) * Math.PI * 2;
    const pt = at(k.mesh(k.geo.leaf, k.mat(colour)), out, 0.005, 0, len, 0.012, wide * (6 / n));
    pt.rotation.z = 0.15;
    pv.add(pt);
    g.add(pv);
  }
  g.add(at(k.mesh(k.geo.ball1, k.mat(centre)), 0, 0.018, 0, cr, cr * 0.7, cr));
}

function flower(k: Kit, g: THREE.Group, heads: THREE.Group[], type: FlowerKind, stage: number, r: () => number) {
  if (stage === 0) {
    sprout(k, g, 1.4);
    return;
  }
  const size = 1.5;
  const stems = stage >= 3 ? 3 : stage === 2 ? 2 : 1;
  for (let i = 0; i < stems; i++) {
    const h = (0.22 + r() * 0.16 + stage * 0.05) * size;
    const bx = (r() - 0.5) * 0.14, bz = (r() - 0.5) * 0.14;
    const lean = (r() - 0.5) * 0.25;
    const st = k.mesh(k.geo.stem, k.mat(0x4f8a3c), false);
    at(st, bx, 0, bz, size, h, size);
    st.rotation.z = lean;
    g.add(st);
    const pivot = new k.T.Group();
    pivot.position.set(bx - Math.sin(lean) * h, Math.cos(lean) * h, bz);
    const hd = head(k, type, stage >= 2);
    hd.scale.setScalar(size * (0.9 + r() * 0.3));
    pivot.add(hd);
    pivot.userData.phase = r() * 6.28;
    pivot.userData.droop = r() < 0.5 ? 1 : -1;
    g.add(pivot);
    heads.push(pivot);
    const lf = k.mesh(k.geo.leaf, k.mat(i % 2 ? 0x5f9e45 : 0x4c8a3a));
    at(lf, bx + 0.05, h * 0.3, bz, 0.08 * size, 0.015 * size, 0.03 * size);
    lf.rotation.y = r() * 3;
    lf.rotation.z = 0.5;
    g.add(lf);
  }
}

function grass(k: Kit, g: THREE.Group, stage: number, r: () => number) {
  const n = 2 + stage;
  const m = k.mat(0x8cc562, { vertexColors: true });
  const m2 = k.mat(0x7ab854, { vertexColors: true });
  for (let i = 0; i < n; i++) {
    const h = 0.2 + stage * 0.06 + r() * 0.08;
    const t = k.mesh(k.geo.tuft, i % 2 ? m2 : m, false);
    at(t, (r() - 0.5) * 0.22, 0, (r() - 0.5) * 0.22, h * 0.95, h, h * 0.95);
    t.rotation.y = r() * Math.PI * 2;
    g.add(t);
  }
}

function clover(k: Kit, g: THREE.Group, stage: number, r: () => number) {
  const n = 3 + stage * 3;
  for (let i = 0; i < n; i++) {
    const x = (r() - 0.5) * 0.35, z = (r() - 0.5) * 0.35;
    for (let j = 0; j < 3; j++) {
      const lf = k.mesh(k.geo.ball1, k.mat(j % 2 ? 0x5c9e44 : 0x4f9139), false);
      const a = (j / 3) * Math.PI * 2;
      at(lf, x + Math.cos(a) * 0.035, 0.03, z + Math.sin(a) * 0.035, 0.035, 0.01, 0.035);
      g.add(lf);
    }
  }
  if (stage >= 2) g.add(at(k.mesh(k.geo.ball1, k.mat(0xf3eef8)), 0.05, 0.09, 0, 0.035));
}

function fern(k: Kit, g: THREE.Group, stage: number, r: () => number) {
  if (stage === 0) {
    sprout(k, g, 1.2);
    return;
  }
  const s = 0.5 + stage * 0.17;
  for (let i = 0; i < 7; i++) {
    const fr = k.mesh(k.geo.leaf, k.mat(i % 2 ? 0x5c9e44 : 0x4d8f3b));
    const piv = new k.T.Group();
    piv.rotation.y = (i / 7) * Math.PI * 2 + r() * 0.3;
    at(fr, 0.28 * s, 0.14 * s, 0, 0.32 * s, 0.03 * s, 0.08 * s);
    fr.rotation.z = 0.5;
    piv.add(fr);
    g.add(piv);
  }
}

function bush(k: Kit, g: THREE.Group, stage: number, r: () => number) {
  if (stage === 0) {
    sprout(k, g, 1.6);
    return;
  }
  const s = 0.35 + stage * 0.16;
  const parts: Array<[number, number, number, number, number]> = [
    [0, 0.32, 0, 0.42, 0x5a9c48],
    [-0.3, 0.25, 0.1, 0.32, 0x66a852],
    [0.3, 0.24, 0.05, 0.33, 0x66a852],
    [0.05, 0.5, -0.05, 0.3, 0x76b75c],
    [-0.15, 0.48, 0.15, 0.22, 0x86c466],
  ];
  parts.forEach((p) => g.add(at(k.mesh(k.geo.ball1, k.mat(p[4])), p[0] * s, p[1] * s, p[2] * s, p[3] * s)));
  if (stage >= 3) {
    for (let i = 0; i < 7; i++) {
      const a = r() * 6.28, b = r() * 1.2;
      g.add(at(k.mesh(k.geo.ball, k.mat(0xf6f3ff)), Math.cos(a) * 0.4 * s * Math.cos(b), (0.35 + Math.sin(b) * 0.35) * s, Math.sin(a) * 0.4 * s * Math.cos(b), 0.05 * s));
    }
  }
}

function rock(k: Kit, g: THREE.Group, r: () => number) {
  // A smooth pebble: a sphere pushed out of round by a few gentle waves, so it
  // has no facets or sharp corners.
  const geo = new k.T.SphereGeometry(1, 14, 10);
  const pos = geo.attributes.position;
  const ph = [r() * 6.28, r() * 6.28, r() * 6.28];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const f = 1 + 0.08 * Math.sin(x * 2.3 + ph[0]) + 0.06 * Math.sin(z * 2.9 + ph[1]) + 0.05 * Math.sin(y * 3.1 + ph[2]);
    pos.setXYZ(i, x * f, y * f, z * f);
  }
  geo.computeVertexNormals();
  const s = 0.14 + r() * 0.14;
  g.add(at(k.mesh(geo, k.mat(0xb4bcc2)), 0, s * 0.35, 0, s * 1.2, s * 0.75, s));
  if (r() < 0.5) g.add(at(k.mesh(k.geo.ball1, k.mat(0x7aa64a)), -s * 0.2, s * 0.85, -s * 0.1, s * 0.55, s * 0.18, s * 0.45));
}

/**
 * The cherry tree at one of its nine stages, from a seed in a mound of soil
 * to a full tree in blossom. Blossom meshes are returned so wilting can drop
 * them.
 */
export function buildCherry(k: Kit, stage: number): { group: THREE.Group; blossoms: THREE.Object3D[]; top: number } {
  const T = k.T;
  const g = new T.Group();
  const blossoms: THREE.Object3D[] = [];
  const bark = k.mat(0x7a4e36);
  if (stage < 0) return { group: g, blossoms, top: 0 };

  // A little mound of turned soil marks the spot from the first day.
  g.add(at(k.mesh(k.geo.ball1, k.mat(0x7d5539)), 0, 0, 0, 0.32, 0.08, 0.28));
  if (stage === 0) {
    g.add(at(k.mesh(k.geo.ball, k.mat(0xa8743f)), 0.02, 0.07, 0, 0.045, 0.035, 0.035));
    return { group: g, blossoms, top: 0.2 };
  }
  if (stage <= 2) {
    const h = stage === 1 ? 0.14 : 0.3;
    g.add(at(k.mesh(k.geo.stem, k.mat(0x6b8f3a), false), 0, 0, 0, 1.4, h, 1.4));
    const n = stage === 1 ? 2 : 4;
    for (let i = 0; i < n; i++) {
      const piv = new T.Group();
      piv.rotation.y = (i / n) * Math.PI * 2;
      const lf = k.mesh(k.geo.leaf, k.mat(i % 2 ? 0x7cb85a : 0x6aa84b));
      at(lf, 0.07, h * (i < 2 ? 1 : 0.65), 0, 0.08, 0.015, 0.04);
      lf.rotation.z = 0.4;
      piv.add(lf);
      g.add(piv);
    }
    return { group: g, blossoms, top: h + 0.1 };
  }

  // A tree. Size grows with the stage; the stake comes out at stage 6.
  const s = [0, 0, 0, 0.45, 0.62, 0.8, 1.0, 1.25, 1.5][stage];
  const tree = new T.Group();
  tree.add(at(k.mesh(new T.CylinderGeometry(0.035, 0.065, 1.3, 6).translate(0, 0.65, 0), bark), 0, 0, 0));
  const b1 = k.mesh(new T.CylinderGeometry(0.018, 0.03, 0.55, 5).translate(0, 0.275, 0), bark);
  at(b1, 0, 0.9, 0);
  b1.rotation.z = -0.7;
  const b2 = k.mesh(new T.CylinderGeometry(0.016, 0.028, 0.5, 5).translate(0, 0.25, 0), bark);
  at(b2, 0, 1.0, 0);
  b2.rotation.set(0, 0.6, 0.75);
  tree.add(b1, b2);
  if (stage <= 5) {
    tree.add(at(k.mesh(k.geo.box, k.mat(0xc39a63)), 0.11, 0.7, 0.03, 0.04, 1.4, 0.04));
    const tie = at(k.mesh(new T.TorusGeometry(0.07, 0.012, 4, 10), k.mat(0xefe6cf)), 0.055, 0.55, 0.02);
    tie.rotation.x = Math.PI / 2;
    tree.add(tie);
  }
  const leafy = stage <= 4;
  const clusters: Array<[number, number, number, number, number]> = [
    [-0.38, 1.38, 0.05, 0.3, 0xf3a9bf], [0.4, 1.32, -0.05, 0.3, 0xf3a9bf], [0, 1.6, 0, 0.36, 0xf3a9bf],
    [-0.15, 1.3, 0.25, 0.25, 0xee94af], [0.2, 1.25, 0.25, 0.24, 0xee94af], [-0.2, 1.62, -0.2, 0.22, 0xf8c6d5],
    [0.18, 1.72, 0.12, 0.22, 0xf8c6d5], [0.45, 1.55, 0.1, 0.18, 0xf8c6d5], [-0.45, 1.55, -0.1, 0.2, 0xf8c6d5],
  ];
  const leafCols = [0x6aa84b, 0x5c9a42, 0x7cb85a];
  clusters.forEach((c, i) => {
    const colour = leafy ? leafCols[i % 3] : c[4];
    const m = at(k.mesh(k.geo.ball1, k.mat(colour)), c[0], c[1], c[2], c[3] * (leafy ? 0.8 : 1));
    tree.add(m);
    if (!leafy && i % 3 !== 1) blossoms.push(m);
  });
  if (stage >= 5) {
    const br = rng(11);
    const count = stage === 5 ? 6 : 18;
    for (let i = 0; i < count; i++) {
      const a = br() * 6.28, e = br() * 1.3 - 0.2;
      const m = at(k.mesh(k.geo.ball, k.mat(0xfff4f7), false), Math.cos(a) * 0.45 * Math.cos(e), 1.5 + Math.sin(e) * 0.32, Math.sin(a) * 0.45 * Math.cos(e), 0.045);
      tree.add(m);
      if (i % 2) blossoms.push(m);
    }
  }
  tree.scale.setScalar(s);
  g.add(tree);
  return { group: g, blossoms, top: 1.7 * s };
}
