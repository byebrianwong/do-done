/**
 * What can grow in the garden in phase 1.
 *
 * Every plant here arrives on its own: phase 1 has no seed stand, so the mix
 * is chosen by the engine. `fromDay` holds a species back until the user has
 * worked that many days, so the first week is grass and daisies and the
 * variety builds up. `weight` sets how often a species is picked among those
 * available. `growEvery` is how many days worked one growth stage takes.
 */
export const GARDEN_SPECIES = [
  "grass",
  "clover",
  "daisy",
  "bluebell",
  "poppy",
  "marigold",
  "cosmos",
  "tulip",
  "fern",
  "bush",
  "rock",
] as const;

export type GardenSpecies = (typeof GARDEN_SPECIES)[number];

export interface SpeciesInfo {
  /** Plural name for counts, as an agent or a screen reader would say it. */
  plural: string;
  /** Days worked before this species can appear. */
  fromDay: number;
  /** Relative chance of being picked among the species available. */
  weight: number;
  /** Number of growth stages after the first. 0 means it never changes. */
  maxStage: number;
  /** Days worked per growth stage. */
  growEvery: number;
}

export const SPECIES: Record<GardenSpecies, SpeciesInfo> = {
  grass: { plural: "grass tufts", fromDay: 1, weight: 5, maxStage: 2, growEvery: 1 },
  clover: { plural: "clover patches", fromDay: 2, weight: 3, maxStage: 2, growEvery: 2 },
  daisy: { plural: "daisies", fromDay: 2, weight: 4, maxStage: 3, growEvery: 1 },
  bluebell: { plural: "bluebells", fromDay: 5, weight: 3, maxStage: 3, growEvery: 2 },
  poppy: { plural: "poppies", fromDay: 7, weight: 3, maxStage: 3, growEvery: 2 },
  marigold: { plural: "marigolds", fromDay: 10, weight: 2, maxStage: 3, growEvery: 2 },
  cosmos: { plural: "cosmos", fromDay: 14, weight: 2, maxStage: 3, growEvery: 2 },
  tulip: { plural: "tulips", fromDay: 21, weight: 2, maxStage: 3, growEvery: 3 },
  fern: { plural: "ferns", fromDay: 12, weight: 2, maxStage: 3, growEvery: 3 },
  bush: { plural: "bushes", fromDay: 20, weight: 1.5, maxStage: 4, growEvery: 5 },
  rock: { plural: "rocks", fromDay: 3, weight: 1, maxStage: 0, growEvery: 1 },
};

/**
 * Days worked at which the cherry tree reaches each stage after the seed.
 *
 * Stage 0 is the seed, planted on the first day worked. The last stage, a
 * full tree in blossom, takes a year of days worked. The early stages come
 * quickly so the first week has something to watch.
 */
export const CHERRY_STAGE_DAYS = [1, 3, 7, 14, 30, 60, 120, 240, 365] as const;

export const CHERRY_MAX_STAGE = CHERRY_STAGE_DAYS.length - 1;

/** Names for each cherry stage, for MCP and screen readers. */
export const CHERRY_STAGE_NAMES = [
  "a planted seed",
  "a sprout",
  "a seedling",
  "a small sapling",
  "a sapling",
  "a young tree with its first blossom",
  "a young tree in blossom",
  "a cherry tree",
  "a full cherry tree in blossom",
] as const;
