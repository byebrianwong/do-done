/**
 * The hook over `section-transitions.ts`: keeps the ghosts drawn for as long
 * as they take to fold, and tells each row whether it is arriving or leaving.
 *
 * No logic of its own beyond bookkeeping, because there is no renderer here to
 * test a hook with. The decisions are `planTransitions` and its neighbours.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { DraggableSection } from './section-rows';
import {
  NO_TRANSITIONS,
  carryGhosts,
  isEmptyPlan,
  planTransitions,
  rowId,
  sameDrawn,
  withGhosts,
  type TransitionPlan,
} from './section-transitions';
import { ROW_ARRIVE_MS, prefersReducedMotion } from './use-row-exit';

/** How long an id stays noted, covering the write's cache patch. */
const NOTED_MS = 3_000;

function noteIds(noted: Map<string, number>, ids: readonly string[]): void {
  const now = Date.now();
  for (const [id, at] of noted) if (now - at >= NOTED_MS) noted.delete(id);
  for (const id of ids) noted.set(id, now);
}

function recentIds(noted: Map<string, number>): Set<string> {
  const now = Date.now();
  return new Set([...noted].filter(([, at]) => now - at < NOTED_MS).map(([id]) => id));
}

export interface SectionTransitionOptions {
  /** Section keys currently collapsed (`config.collapsed`). */
  collapsed: readonly string[];
  /**
   * Anything else about how the list is drawn (grouping, sort, filters). When
   * it changes the list is a different list, and it snaps rather than
   * animating from the old one.
   */
  resetKey: string;
  trackMoves?: boolean;
  foldRemovedSections?: boolean;
}

export interface SectionTransitions {
  /** What to hand `SectionedDraggableList`: collapsed rows out, ghosts in. */
  sections: DraggableSection[];
  /** The row should open up as it mounts. */
  isArriving: (sectionKey: string, taskId: string) => boolean;
  /** The row is a ghost: fold it shut, and don't let it be dragged or tapped. */
  isDeparting: (sectionKey: string, taskId: string) => boolean;
  /** The header is a ghost. */
  isDepartingSection: (sectionKey: string) => boolean;
  /** Call from a drop that moved a task between sections. */
  noteDragged: (taskId: string) => void;
  /** Call before a write that takes these tasks out of a section together. */
  noteLeaving: (taskIds: readonly string[]) => void;
  /** A section's ids without its ghosts, for the order a drop writes. */
  liveIds: (sectionKey: string, ids: string[]) => string[];
  /** A section's tasks without its ghosts, for counts. */
  liveData: (section: DraggableSection) => DraggableSection['data'];
}

export function useSectionTransitions(
  sections: DraggableSection[],
  opts: SectionTransitionOptions
): SectionTransitions {
  const collapsedKey = opts.collapsed.join('\n');
  const drawn = useMemo(() => {
    const collapsed = new Set(opts.collapsed);
    return sections.map((s) =>
      collapsed.has(s.key) ? { ...s, data: [] as typeof s.data } : s
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sections, collapsedKey]);

  const dragged = useRef(new Map<string, number>());
  const noteDragged = useCallback(
    (taskId: string) => noteIds(dragged.current, [taskId]),
    []
  );
  const leaving = useRef(new Map<string, number>());
  const noteLeaving = useCallback(
    (taskIds: readonly string[]) => noteIds(leaving.current, taskIds),
    []
  );

  const [prev, setPrev] = useState({
    drawn,
    collapsedKey,
    resetKey: opts.resetKey,
  });
  const [plan, setPlan] = useState<TransitionPlan>(NO_TRANSITIONS);

  // Adjusted during render rather than in an effect, so the frame that drops a
  // row from the data is the frame that draws its ghost. An effect would paint
  // one frame with the row simply gone. See react.dev "adjusting state when a
  // prop changes"; `useOptimisticCompleted` does the same.
  //
  // That pattern only stops if the next pass sees no change. So the drawn list
  // is compared by what it shows (`sameDrawn`), not by identity: a caller that
  // rebuilds an equal list on every render would otherwise set state on every
  // pass, and React gives up with "Too many re-renders". The collapsed set is
  // compared on its own, because collapsing a section that is already empty
  // changes nothing that is drawn.
  if (
    prev.resetKey !== opts.resetKey ||
    prev.collapsedKey !== collapsedKey ||
    !sameDrawn(prev.drawn, drawn)
  ) {
    let next = NO_TRANSITIONS;
    if (prev.resetKey === opts.resetKey && !prefersReducedMotion()) {
      next = carryGhosts(
        plan,
        planTransitions(prev.drawn, drawn, {
          collapsedBefore: new Set(prev.collapsedKey ? prev.collapsedKey.split('\n') : []),
          collapsedAfter: new Set(opts.collapsed),
          trackMoves: opts.trackMoves,
          foldRemovedSections: opts.foldRemovedSections,
          dragged: recentIds(dragged.current),
          leaving: recentIds(leaving.current),
        }),
        drawn,
        opts.trackMoves === true
      );
    }
    setPrev({ drawn, collapsedKey, resetKey: opts.resetKey });
    setPlan(next);
  }

  // Ghosts are dropped once they have folded. A frame or two of slack so the
  // last frame of the fold is drawn before the row goes; at that point it is
  // zero high, so dropping it moves nothing.
  //
  // The arrivals go at the same time. They are only read as a row mounts, and
  // a row of an opened section that mounts later than this is one the user
  // scrolled to, which must not open up again.
  useEffect(() => {
    if (isEmptyPlan(plan)) return;
    const t = setTimeout(() => {
      setPlan((cur) => (cur === plan ? NO_TRANSITIONS : cur));
    }, ROW_ARRIVE_MS + 50);
    return () => clearTimeout(t);
  }, [plan]);

  const shown = useMemo(() => withGhosts(drawn, plan), [drawn, plan]);

  const ghostIds = useMemo(
    () =>
      new Set([
        ...plan.ghostRows.map((g) => rowId(g.sectionKey, g.task.id)),
        ...plan.ghostSections.flatMap(({ section }) =>
          section.data.map((t) => rowId(section.key, t.id))
        ),
      ]),
    [plan]
  );
  const ghostSectionKeys = useMemo(
    () => new Set(plan.ghostSections.map((g) => g.section.key)),
    [plan]
  );

  const isArriving = useCallback(
    (sectionKey: string, taskId: string) =>
      plan.arriving.has(rowId(sectionKey, taskId)),
    [plan]
  );
  const isDeparting = useCallback(
    (sectionKey: string, taskId: string) =>
      ghostIds.has(rowId(sectionKey, taskId)),
    [ghostIds]
  );
  const isDepartingSection = useCallback(
    (sectionKey: string) => ghostSectionKeys.has(sectionKey),
    [ghostSectionKeys]
  );

  const liveIds = useCallback(
    (sectionKey: string, ids: string[]) =>
      ghostIds.size === 0
        ? ids
        : ids.filter((id) => !ghostIds.has(rowId(sectionKey, id))),
    [ghostIds]
  );
  const liveData = useCallback(
    (section: DraggableSection) =>
      ghostIds.size === 0
        ? section.data
        : section.data.filter((t) => !ghostIds.has(rowId(section.key, t.id))),
    [ghostIds]
  );

  return {
    sections: shown,
    liveIds,
    liveData,
    isArriving,
    isDeparting,
    isDepartingSection,
    noteDragged,
    noteLeaving,
  };
}
