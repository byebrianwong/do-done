import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { GARDEN_SPECIES, SPECIES, CHERRY_MAX_STAGE } from "@do-done/shared";
import { createKit } from "./kit.js";
import { buildCherry, buildPlant } from "./plants.js";

// The renderer needs WebGL, which node has no way to provide. These build the
// scene graph only, which is where a species or stage with no builder, or a
// builder that throws, would show up.
describe("plant builders", () => {
  const kit = createKit(THREE);

  it("builds every species at every stage", () => {
    for (const species of GARDEN_SPECIES) {
      for (let stage = 0; stage <= SPECIES[species].maxStage; stage++) {
        const b = buildPlant(kit, { id: `${species}-${stage}`, species, x: 3, z: -2, stage, maxStage: SPECIES[species].maxStage, sproutedOn: 2 });
        let meshes = 0;
        b.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes++; });
        expect(meshes, `${species} at stage ${stage}`).toBeGreaterThan(0);
        expect(Math.abs(b.group.position.x - 3)).toBeLessThanOrEqual(0.25);
      }
    }
  });

  it("gives open flowers heads that wilting can droop, and sprouts none", () => {
    const sprout = buildPlant(kit, { id: "a", species: "daisy", x: 0, z: 0, stage: 0, maxStage: 3, sproutedOn: 2 });
    const open = buildPlant(kit, { id: "b", species: "daisy", x: 0, z: 0, stage: 3, maxStage: 3, sproutedOn: 2 });
    expect(sprout.heads).toHaveLength(0);
    expect(open.heads).toHaveLength(3);
  });

  it("looks the same every time for the same plant", () => {
    const p = { id: "17-0", species: "poppy" as const, x: 1, z: 1, stage: 2, maxStage: 3, sproutedOn: 17 };
    const a = buildPlant(kit, p), b = buildPlant(kit, p);
    expect(a.group.position.toArray()).toEqual(b.group.position.toArray());
    expect(a.group.rotation.y).toBe(b.group.rotation.y);
  });

  it("builds the cherry at every stage, with blossom only once it flowers", () => {
    expect(buildCherry(kit, -1).group.children).toHaveLength(0);
    for (let s = 0; s <= CHERRY_MAX_STAGE; s++) {
      const c = buildCherry(kit, s);
      expect(c.group.children.length, `stage ${s}`).toBeGreaterThan(0);
      expect(c.blossoms.length > 0, `stage ${s} blossom`).toBe(s >= 5);
    }
  });
});
