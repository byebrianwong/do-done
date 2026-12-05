/**
 * Which half of a swap tab you are on.
 *
 * Two of the four tabs hold two views each — Today ⟷ Upcoming, All ⟷ Inbox —
 * and only the view you are on is named. The header carries the swap; the tab
 * bar carries a stable label and the current view's *icon*.
 *
 * A module-level store rather than a context, for the same reason
 * `lib/auto-sync-notice.ts` is one: the deep-link routes (`/today`,
 * `/upcoming`, which the home-screen widgets and the launcher shortcuts open)
 * sit *outside* the tab layout and still have to say which half they mean.
 * A provider there would either have to wrap the whole app or be unreachable
 * from exactly the callers that need it.
 *
 * Deliberately not in the query cache: this is navigation, not data, and
 * `invalidateTasks()` sweeps everything under `taskKeys.all`.
 */
import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type AgendaMode = 'today' | 'upcoming';
export type TasksMode = 'all' | 'inbox';

/**
 * How the Agenda tab draws its two views. `list` is Today and Upcoming as
 * lists. `timeline` draws the same two ranges on a time axis: Today becomes
 * the day view and Upcoming the 3-day view. It is a separate setting from the
 * mode, so the swap and the deep links keep meaning Today ⟷ Upcoming in both.
 */
export type AgendaLayout = 'list' | 'timeline';

/**
 * Why a mode last changed. `swap` is the user swapping (the header button or a
 * re-tap of the tab); `set` is anything else — a deep link, a notification, or
 * the launch-time restore. Only a swap animates; see `lib/swap-motion.ts`.
 */
export type ModeChangeCause = 'swap' | 'set';

export interface ViewModes {
  agenda: AgendaMode;
  tasks: TasksMode;
  agendaLayout: AgendaLayout;
}

const AGENDA_KEY = 'nav:mode:agenda';
const TASKS_KEY = 'nav:mode:tasks';
const AGENDA_LAYOUT_KEY = 'nav:layout:agenda';

// Both default to the half people live in, so a first launch — and any launch
// where the read fails — opens on Today and All.
let state: ViewModes = { agenda: 'today', tasks: 'all', agendaLayout: 'list' };

/**
 * Whether anything has set a mode since launch. A deep link into `/upcoming`
 * can land before the stored modes have been read back, and the *link* is the
 * newer instruction — without this the restore would quietly overrule it.
 */
let touched = false;
/** The same, for the layout. Only the header toggle sets it. */
let layoutTouched = false;

const lastCause: { agenda: ModeChangeCause; tasks: ModeChangeCause } = {
  agenda: 'set',
  tasks: 'set',
};

/** Why the given tab's mode last changed. Read during the render it causes. */
export function modeChangeCause(tab: 'agenda' | 'tasks'): ModeChangeCause {
  return lastCause[tab];
}

const subscribers = new Set<() => void>();

function emit(): void {
  for (const cb of subscribers) cb();
}

function subscribe(cb: () => void): () => void {
  subscribers.add(cb);
  return () => {
    subscribers.delete(cb);
  };
}

function snapshot(): ViewModes {
  return state;
}

export function setAgendaMode(
  mode: AgendaMode,
  cause: ModeChangeCause = 'set'
): void {
  touched = true;
  if (state.agenda === mode) return;
  lastCause.agenda = cause;
  state = { ...state, agenda: mode };
  emit();
  AsyncStorage.setItem(AGENDA_KEY, mode).catch(() => {});
}

export function setTasksMode(
  mode: TasksMode,
  cause: ModeChangeCause = 'set'
): void {
  touched = true;
  if (state.tasks === mode) return;
  lastCause.tasks = cause;
  state = { ...state, tasks: mode };
  emit();
  AsyncStorage.setItem(TASKS_KEY, mode).catch(() => {});
}

/**
 * Switch the Agenda tab between lists and the timeline. Recorded as a swap so
 * the two crossfade, the same as Today ⟷ Upcoming.
 */
export function setAgendaLayout(layout: AgendaLayout): void {
  layoutTouched = true;
  if (state.agendaLayout === layout) return;
  lastCause.agenda = 'swap';
  state = { ...state, agendaLayout: layout };
  emit();
  AsyncStorage.setItem(AGENDA_LAYOUT_KEY, layout).catch(() => {});
}

export function toggleAgendaLayout(): void {
  setAgendaLayout(state.agendaLayout === 'list' ? 'timeline' : 'list');
}

export function toggleAgendaMode(): void {
  setAgendaMode(state.agenda === 'today' ? 'upcoming' : 'today', 'swap');
}

export function toggleTasksMode(): void {
  setTasksMode(state.tasks === 'all' ? 'inbox' : 'all', 'swap');
}

/** Read back what the app last opened on. Called once, from the root layout. */
export async function hydrateViewModes(): Promise<void> {
  let stored: [string | null, string | null, string | null];
  try {
    stored = (await Promise.all([
      AsyncStorage.getItem(AGENDA_KEY),
      AsyncStorage.getItem(TASKS_KEY),
      AsyncStorage.getItem(AGENDA_LAYOUT_KEY),
    ])) as [string | null, string | null, string | null];
  } catch {
    // The defaults are a good answer; a failed read must not block the tabs.
    return;
  }
  const [agenda, tasks, layout] = stored;
  // A deep link that set a mode wins over the stored modes, but says nothing
  // about the layout, so the layout is restored on its own terms.
  const next: ViewModes = {
    agenda: touched ? state.agenda : agenda === 'upcoming' ? 'upcoming' : 'today',
    tasks: touched ? state.tasks : tasks === 'inbox' ? 'inbox' : 'all',
    agendaLayout: layoutTouched
      ? state.agendaLayout
      : layout === 'timeline'
        ? 'timeline'
        : 'list',
  };
  if (
    next.agenda === state.agenda &&
    next.tasks === state.tasks &&
    next.agendaLayout === state.agendaLayout
  ) {
    return;
  }
  lastCause.agenda = 'set';
  lastCause.tasks = 'set';
  state = next;
  emit();
}

/** Test seam. */
export function resetViewModes(): void {
  state = { agenda: 'today', tasks: 'all', agendaLayout: 'list' };
  touched = false;
  layoutTouched = false;
  lastCause.agenda = 'set';
  lastCause.tasks = 'set';
  emit();
}

export function useViewMode(): ViewModes {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
