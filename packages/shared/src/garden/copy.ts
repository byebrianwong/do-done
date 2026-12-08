import { CHERRY_STAGE_NAMES } from "./catalogue.js";
import { dayDiff, type GardenState } from "./engine.js";

/**
 * The words under the garden, on web and on the phone.
 *
 * Shared so the two can't describe the same garden differently, and so the
 * wording is testable in node, which on mobile is the only place anything is.
 */
export interface GardenCaption {
  /** "57 days worked", or the invitation on an empty garden. */
  title: string;
  /** When the last task was finished. Null on an empty garden. */
  last: string | null;
  /** Wilting, coming back, or the cherry's stage. Null on an empty garden. */
  note: string | null;
  /** True while wilting (not while coming back), for a warning colour. */
  wilting: boolean;
}

const WILT_WORDS = ["", "drooping", "closed up", "asleep"] as const;

export function gardenCaption(state: GardenState, today: string): GardenCaption {
  if (state.daysWorked === 0) {
    return { title: "Finish a task to plant the first seed.", last: null, note: null, wilting: false };
  }
  const since = state.lastWorked ? dayDiff(state.lastWorked, today) : 0;
  const last =
    since <= 0
      ? "You finished something today."
      : since === 1
        ? "Last finished task: yesterday."
        : `Last finished task: ${since} days ago.`;
  const title = `${state.daysWorked} ${state.daysWorked === 1 ? "day" : "days"} worked`;
  if (state.recovering) {
    return { title, last, note: "It's coming back. One more day with a finished task restores it.", wilting: false };
  }
  if (state.wiltLevel > 0) {
    return { title, last, note: `It's ${WILT_WORDS[state.wiltLevel]}. Finishing a task brings it halfway back.`, wilting: true };
  }
  return { title, last, note: `The cherry tree is ${CHERRY_STAGE_NAMES[state.cherryStage]}.`, wilting: false };
}
