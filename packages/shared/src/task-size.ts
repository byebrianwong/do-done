/**
 * The six task sizes, and how a size is shown.
 *
 * This is the one list. The pickers on web and mobile and the typed `#xs` to
 * `#xxl` codes all read it. They used to keep separate copies, and the copies
 * disagreed: `#l` set 4 hours, while the pickers called 4 hours "ML" and used
 * "L" for 8 hours.
 *
 * A size is stored as minutes in `tasks.duration_minutes`, which can hold any
 * number ("~45m" is 45), so reading one back goes through `taskSizeIndex`.
 */

import { formatDuration } from "./utils.js";

export interface TaskSize {
  /** What picking this size stores. */
  minutes: number;
  /** The code, also typed as `#xs` to `#xxl`. */
  code: string;
  /** The size spelled out. */
  name: string;
  /** The time it stands for, in a list or a hover label. */
  label: string;
  /** The time in the least width. */
  short: string;
}

export const TASK_SIZES: readonly TaskSize[] = [
  { minutes: 30, code: "XS", name: "Extra small", label: "under 30 min", short: "<30m" },
  { minutes: 60, code: "S", name: "Small", label: "1 hr", short: "1h" },
  { minutes: 120, code: "M", name: "Medium", label: "2 hrs", short: "2h" },
  { minutes: 240, code: "L", name: "Large", label: "4 hrs", short: "4h" },
  { minutes: 480, code: "XL", name: "Extra large", label: "8 hrs", short: "8h" },
  { minutes: 960, code: "XXL", name: "Huge", label: "16 hrs or more", short: "16h+" },
];

/** Which size an estimate falls in, or -1 with no estimate. */
export function taskSizeIndex(minutes: number | null): number {
  if (!minutes) return -1;
  const index = TASK_SIZES.findIndex((size) => minutes <= size.minutes);
  // Between 8 and 16 hours is already the top size, and so is anything past it.
  return index === -1 ? TASK_SIZES.length - 1 : index;
}

/**
 * "Small · 1h". An estimate that is not one of the presets keeps its own time,
 * so 45 minutes reads "Small · 45m" rather than being rounded to the hour.
 */
export function describeTaskSize(minutes: number | null): string | null {
  const size = TASK_SIZES[taskSizeIndex(minutes)];
  if (!size || !minutes) return null;
  const time = minutes === size.minutes ? size.short : formatDuration(minutes);
  return `${size.name} · ${time}`;
}

/** Minutes on a 12-hour clock face. */
const CLOCK_FACE_MINUTES = 12 * 60;

/**
 * How much of a clock face an estimate covers, from 0 to 1.
 *
 * It is the share of a 12-hour face the hour hand would sweep in that time, so
 * 1 hour is 1/12 and 4 hours is 1/3. Each size is double the one before, and
 * its wedge is too. Filling one sixth more per size would show equal steps for
 * times that double. 16 hours goes past a full turn, so it fills the face.
 */
export function clockFill(minutes: number | null): number {
  if (!minutes || minutes < 0) return 0;
  return Math.min(minutes / CLOCK_FACE_MINUTES, 1);
}
