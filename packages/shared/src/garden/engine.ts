import {
  CHERRY_MAX_STAGE,
  CHERRY_STAGE_DAYS,
  GARDEN_SPECIES,
  SPECIES,
  type GardenSpecies,
} from "./catalogue.js";

/**
 * The garden, worked out from the days a user finished a task.
 *
 * Nothing about the garden is stored. It is replayed from the list of days
 * worked every time, so every device draws the same garden and there is no
 * state to sync or repair. The randomness comes from a generator seeded by the
 * user id and the day's index. The same history therefore always gives the
 * same garden, and a new day only adds to it.
 *
 * Two promises the tests hold this to:
 * - **It never shrinks.** Adding a day worked never removes a plant, never
 *   moves one and never lowers a stage.
 * - **Nothing dies.** Wilting is a level the renderer draws. It never changes
 *   the plants.
 */

export interface GardenPlant {
  /** Stable id: the day index it sprouted on and its order that day. */
  id: string;
  species: GardenSpecies;
  /** Tile coordinates. x runs left to right, z back to front; (0,0) is the cherry. */
  x: number;
  z: number;
  /** Growth stage, 0 to maxStage. */
  stage: number;
  maxStage: number;
  /** Which day worked (1-based) it sprouted on. */
  sproutedOn: number;
}

export type WiltLevel = 0 | 1 | 2 | 3;

export interface GardenState {
  /** Days on which at least one task was finished. */
  daysWorked: number;
  /** The most recent day worked, or null if there are none. */
  lastWorked: string | null;
  /** Full days since the last day worked, not counting today. */
  daysAway: number;
  /** Half-sizes of the cleared ellipse, in tiles. */
  clearing: { rx: number; rz: number };
  /** -1 before the first day worked, then 0 (seed) to CHERRY_MAX_STAGE. */
  cherryStage: number;
  plants: GardenPlant[];
  /** 0 fine, 1 drooping, 2 closed up, 3 asleep. */
  wiltLevel: WiltLevel;
  /** The same as a number from 0 to 1, after any revival. What the renderer draws. */
  wilt: number;
  /** Came back after wilting, and is halfway recovered until the next day worked. */
  recovering: boolean;
  /** The seed the garden was drawn with. */
  seed: number;
}

export interface BuildGardenInput {
  /** Days worked, as YYYY-MM-DD. Any order; duplicates are ignored. */
  days: ReadonlyArray<string>;
  /** Today, as YYYY-MM-DD, in the same zone as the days. */
  today: string;
  /** From gardenSeed(userId). */
  seed: number;
}

/** Days without a finished task before each wilt level begins. */
export const WILT_THRESHOLDS = [5, 10, 21] as const;

/**
 * How far the clearing reaches after a number of days worked.
 *
 * The first day clears about 3×3 tiles. A month is about 11×7, a year most of
 * the field. Past a year it keeps creeping outwards very slowly.
 */
const CLEAR_DAYS = [0, 7, 30, 90, 180, 365];
const CLEAR_RZ = [1.2, 2.3, 3.6, 5.0, 6.4, 10.5];
const CLEAR_ASPECT = 1.45;
const CLEAR_RZ_MAX = 12;

export function clearingFor(daysWorked: number): { rx: number; rz: number } {
  let rz: number;
  const n = Math.max(0, daysWorked);
  if (n >= CLEAR_DAYS[CLEAR_DAYS.length - 1]) {
    const extra = (n - 365) / 365;
    rz = Math.min(CLEAR_RZ_MAX, CLEAR_RZ[CLEAR_RZ.length - 1] + extra * 0.75);
  } else {
    let i = 0;
    while (n > CLEAR_DAYS[i + 1]) i++;
    const t = (n - CLEAR_DAYS[i]) / (CLEAR_DAYS[i + 1] - CLEAR_DAYS[i]);
    rz = CLEAR_RZ[i] + (CLEAR_RZ[i + 1] - CLEAR_RZ[i]) * t;
  }
  return { rx: round2(rz * CLEAR_ASPECT), rz: round2(rz) };
}

/** The cherry's stage after a number of days worked. -1 means not planted yet. */
export function cherryStageFor(daysWorked: number): number {
  let stage = -1;
  for (let i = 0; i < CHERRY_STAGE_DAYS.length; i++) {
    if (daysWorked >= CHERRY_STAGE_DAYS[i]) stage = i;
  }
  return Math.min(stage, CHERRY_MAX_STAGE);
}

export function wiltLevelFor(daysAway: number): WiltLevel {
  if (daysAway >= WILT_THRESHOLDS[2]) return 3;
  if (daysAway >= WILT_THRESHOLDS[1]) return 2;
  if (daysAway >= WILT_THRESHOLDS[0]) return 1;
  return 0;
}

/** A 32-bit seed from a user id (FNV-1a). */
export function gardenSeed(userId: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < userId.length; i++) {
    h ^= userId.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Seeded generator (mulberry32). */
export function gardenRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Most of the clearing is left as lawn. Sprouting stops while more than this
 * share of the cleared tiles is planted, so the garden never turns into a
 * solid carpet. It starts again as the clearing grows.
 */
const MAX_PLANTED_SHARE = 0.34;

/** The cherry's own tile and its neighbours stay free for its canopy. */
const CHERRY_RESERVE = 1;

export function buildGarden(input: BuildGardenInput): GardenState {
  const days = [...new Set(input.days.filter(isIsoDay))].sort();
  // A day after today can't have been worked yet. Drop it rather than let a
  // clock difference between devices grow the garden early.
  const worked = days.filter((d) => d <= input.today);
  const n = worked.length;
  const seed = input.seed >>> 0;

  const plants: GardenPlant[] = [];
  const taken = new Set<string>();
  for (let x = -CHERRY_RESERVE; x <= CHERRY_RESERVE; x++) {
    for (let z = -CHERRY_RESERVE; z <= CHERRY_RESERVE; z++) taken.add(key(x, z));
  }

  // Day 1 is the cherry seed alone. Wild plants start on day 2.
  for (let day = 2; day <= n; day++) {
    // Each day's luck comes from its date, not its position, so a day that is
    // recorded late (an offline completion) changes as little as possible.
    const r = gardenRng(mix(seed, gardenSeed(worked[day - 1])));
    const clear = clearingFor(day);
    const cells = Math.PI * clear.rx * clear.rz;
    const room = cells * MAX_PLANTED_SHARE - plants.length;
    if (room < 1) continue;

    let count = r() < 0.6 ? 1 : 0;
    if (r() < 0.22) count++;
    count = Math.min(count, Math.floor(room));

    for (let i = 0; i < count; i++) {
      const species = pickSpecies(r, day);
      const spot = findSpot(r, clear, taken);
      if (!spot) break;
      taken.add(key(spot[0], spot[1]));
      plants.push({
        id: `${day}-${i}`,
        species,
        x: spot[0],
        z: spot[1],
        stage: 0,
        maxStage: SPECIES[species].maxStage,
        sproutedOn: day,
      });
    }
  }

  for (const p of plants) {
    const info = SPECIES[p.species];
    p.stage = Math.min(info.maxStage, Math.floor((n - p.sproutedOn) / info.growEvery));
  }

  const lastWorked = n ? worked[n - 1] : null;
  const daysAway = lastWorked ? Math.max(0, dayDiff(lastWorked, input.today) - 1) : 0;
  let wiltLevel = wiltLevelFor(daysAway);
  let recovering = false;

  // Coming back: the first day worked after a wilt brings the garden halfway
  // back, and it stays halfway until the next day worked. The gap that caused
  // the wilt is the one before the latest day worked.
  if (n >= 2 && lastWorked) {
    const gapBefore = dayDiff(worked[n - 2], lastWorked) - 1;
    const before = wiltLevelFor(gapBefore);
    if (before > wiltLevel) {
      recovering = true;
      wiltLevel = before;
    }
  }
  const wilt = round2((wiltLevel / 3) * (recovering ? 0.5 : 1));

  return {
    daysWorked: n,
    lastWorked,
    daysAway,
    clearing: clearingFor(n),
    cherryStage: cherryStageFor(n),
    plants,
    wiltLevel,
    wilt,
    recovering,
    seed,
  };
}

/** Plant counts by species, largest first. */
export function countPlants(state: GardenState): Array<{ species: GardenSpecies; count: number }> {
  const counts = new Map<GardenSpecies, number>();
  for (const p of state.plants) counts.set(p.species, (counts.get(p.species) ?? 0) + 1);
  return GARDEN_SPECIES.filter((s) => counts.has(s))
    .map((species) => ({ species, count: counts.get(species)! }))
    .sort((a, b) => b.count - a.count);
}

function pickSpecies(r: () => number, day: number): GardenSpecies {
  const open = GARDEN_SPECIES.filter((s) => SPECIES[s].fromDay <= day);
  const total = open.reduce((sum, s) => sum + SPECIES[s].weight, 0);
  let roll = r() * total;
  for (const s of open) {
    roll -= SPECIES[s].weight;
    if (roll <= 0) return s;
  }
  return open[open.length - 1];
}

/**
 * A free tile inside the clearing, or null after a few tries.
 *
 * New plants favour the outer half of the clearing, where the newly cleared
 * ground is, so the garden spreads outwards instead of filling the middle.
 */
function findSpot(
  r: () => number,
  clear: { rx: number; rz: number },
  taken: Set<string>
): [number, number] | null {
  for (let attempt = 0; attempt < 14; attempt++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(0.15 + r() * 0.85) * 0.92;
    const x = Math.round(Math.cos(a) * clear.rx * d);
    const z = Math.round(Math.sin(a) * clear.rz * d);
    if ((x / clear.rx) ** 2 + (z / clear.rz) ** 2 > 0.92) continue;
    if (taken.has(key(x, z))) continue;
    return [x, z];
  }
  return null;
}

function key(x: number, z: number): string {
  return `${x},${z}`;
}

function mix(seed: number, day: number): number {
  return (Math.imul(seed ^ (day * 0x9e3779b1), 0x85ebca6b) ^ day) >>> 0;
}

function isIsoDay(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

/** Whole days from a to b (b later is positive). Both are YYYY-MM-DD. */
export function dayDiff(a: string, b: string): number {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
