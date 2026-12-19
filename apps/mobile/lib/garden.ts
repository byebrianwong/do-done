import { useSyncExternalStore } from 'react';
import { buildGarden, gardenSeed, todayLocalISO, type GardenState } from '@do-done/shared';
import { getGarden } from './supabase';

/**
 * The garden's state, held once for the whole app.
 *
 * A module store, like `completion-streak.ts`: the Today strip, the full
 * garden screen and the widget snapshot all read the same garden, and none of
 * them should start its own fetch. It loads on sign-in from `_layout`, and
 * re-reads a moment after any task write, because the database records the
 * day worked inside that same write.
 *
 * Most of those re-reads find nothing new: the first finished task of a day
 * adds the day, and every later write leaves it alone. So the garden is built
 * and published only when the days, the date or the account has changed.
 * Publishing it anyway made the 3D scene rebuild after every write.
 */

export interface GardenSnapshot {
  /** loading before the first read; error only if no garden was ever read. */
  status: 'loading' | 'ready' | 'error';
  state: GardenState | null;
}

const LOADING: GardenSnapshot = { status: 'loading', state: null };

let snapshot: GardenSnapshot = LOADING;
let days: string[] | null = null;
let userId: string | null = null;
/** What the published garden was built from. Null when there is none. */
let builtFrom: string | null = null;
let inFlight: Promise<void> | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let generation = 0;
const listeners = new Set<() => void>();

function publish(next: GardenSnapshot) {
  snapshot = next;
  listeners.forEach((l) => l());
}

/**
 * Build the garden from the days already read and publish it, unless the one
 * showing was built from the same account, date and days. Called after a read,
 * and on resume for a new "today".
 */
function rebuild() {
  if (!days || !userId) return;
  const today = todayLocalISO();
  const from = [userId, today, ...days].join(' ');
  if (from === builtFrom) return;
  builtFrom = from;
  publish({ status: 'ready', state: buildGarden({ days, today, seed: gardenSeed(userId) }) });
}

/** Read the days worked. Safe to call repeatedly: a second call joins the first. */
export function loadGarden(): Promise<void> {
  if (inFlight) return inFlight;
  const gen = generation;
  inFlight = (async () => {
    try {
      const { api, userId: id } = await getGarden();
      if (!id) return;
      const { data, error } = await api.days();
      if (gen !== generation) return;
      if (error) {
        // Keep whatever is already showing. Only a garden never read says so.
        if (snapshot.status !== 'ready') publish({ status: 'error', state: null });
        return;
      }
      days = data;
      userId = id;
      rebuild();
    } catch {
      if (gen === generation && snapshot.status !== 'ready') publish({ status: 'error', state: null });
    } finally {
      if (gen === generation) inFlight = null;
    }
  })();
  return inFlight;
}

/** Re-read shortly after a task write. Debounced, since writes come in bursts. */
export function scheduleGardenRefresh(delayMs = 1500): void {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    void loadGarden();
  }, delayMs);
}

/** On resume: the day may have changed, which can start or deepen a wilt. */
export function refreshGardenDay(): void {
  rebuild();
  void loadGarden();
}

/** Drop everything on sign-out, so the next account starts with its own garden. */
export function resetGarden(): void {
  generation++;
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = null;
  inFlight = null;
  days = null;
  userId = null;
  builtFrom = null;
  publish(LOADING);
}

export function getGardenSnapshot(): GardenSnapshot {
  return snapshot;
}

export function subscribeGarden(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useGarden(): GardenSnapshot {
  return useSyncExternalStore(subscribeGarden, getGardenSnapshot, getGardenSnapshot);
}
