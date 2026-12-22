import { describe, expect, it } from 'vitest';
import type { Task } from '@do-done/shared';

import {
  NO_TRANSITIONS,
  carryGhosts,
  planTransitions,
  rowId,
  sameDrawn,
  withGhosts,
} from './section-transitions';
import type { DraggableSection } from './section-rows';

const t = (id: string) => ({ id }) as Task;
const sec = (key: string, ...ids: string[]): DraggableSection => ({
  key,
  title: key,
  data: ids.map(t),
});
const none = new Set<string>();
const shape = (sections: DraggableSection[]) =>
  sections.map((s) => `${s.key}:${s.data.map((x) => x.id).join(',')}`);

describe('planTransitions: collapse and expand', () => {
  it('keeps the rows of a section that just closed, so they can fold', () => {
    const plan = planTransitions(
      [sec('a', '1', '2'), sec('b', '3')],
      [sec('a'), sec('b', '3')],
      { collapsedBefore: none, collapsedAfter: new Set(['a']) }
    );
    expect(plan.ghostRows.map((g) => [g.sectionKey, g.task.id, g.index])).toEqual([
      ['a', '1', 0],
      ['a', '2', 1],
    ]);
    expect(plan.arriving.size).toBe(0);
  });

  it('opens the rows of a section that just expanded', () => {
    const plan = planTransitions(
      [sec('a'), sec('b', '3')],
      [sec('a', '1', '2'), sec('b', '3')],
      { collapsedBefore: new Set(['a']), collapsedAfter: none }
    );
    expect([...plan.arriving]).toEqual([rowId('a', '1'), rowId('a', '2')]);
    expect(plan.ghostRows).toEqual([]);
  });

  it('does nothing when nothing was toggled, so a refetch never animates', () => {
    const plan = planTransitions(
      [sec('a', '1'), sec('b', '3')],
      [sec('a', '1', '4'), sec('b')],
      { collapsedBefore: none, collapsedAfter: none }
    );
    expect(plan).toEqual({ ghostRows: [], ghostSections: [], arriving: new Set() });
  });

  it('ignores a collapsed key for a section that was not drawn before', () => {
    const plan = planTransitions([], [sec('a')], {
      collapsedBefore: none,
      collapsedAfter: new Set(['a']),
    });
    expect(plan.ghostRows).toEqual([]);
  });
});

describe('planTransitions: moves', () => {
  const before = [sec('focus', 'a', 'b'), sec('other', 'c', 'd')];
  const after = [sec('focus', 'b', 'c'), sec('other', 'd')];

  it('folds the task out of the section it left and opens it in the new one', () => {
    const plan = planTransitions(before, after, {
      collapsedBefore: none,
      collapsedAfter: none,
      trackMoves: true,
    });
    expect(plan.ghostRows.map((g) => [g.sectionKey, g.task.id, g.index])).toEqual([
      ['other', 'c', 0],
    ]);
    expect([...plan.arriving]).toEqual([rowId('focus', 'c')]);
  });

  it('is off unless the list asks for it', () => {
    const plan = planTransitions(before, after, {
      collapsedBefore: none,
      collapsedAfter: none,
    });
    expect(plan.ghostRows).toEqual([]);
    expect(plan.arriving.size).toBe(0);
  });

  it('leaves a dragged task alone: the drop already put it there', () => {
    const plan = planTransitions(before, after, {
      collapsedBefore: none,
      collapsedAfter: none,
      trackMoves: true,
      dragged: new Set(['c']),
    });
    expect(plan.ghostRows).toEqual([]);
    expect(plan.arriving.size).toBe(0);
  });

  it('does not count a task that left by completing as a move', () => {
    const plan = planTransitions(before, [sec('focus', 'b'), sec('other', 'c', 'd')], {
      collapsedBefore: none,
      collapsedAfter: none,
      trackMoves: true,
    });
    expect(plan.ghostRows).toEqual([]);
  });
});

describe('planTransitions: removed sections', () => {
  it('folds away the header of a section that left the list', () => {
    const plan = planTransitions(
      [sec('a', '1'), sec('b', '2'), sec('c', '3')],
      [sec('a', '1'), sec('c', '3')],
      { collapsedBefore: none, collapsedAfter: none, foldRemovedSections: true }
    );
    expect(plan.ghostSections.map((g) => [g.section.key, g.index, g.section.data])).toEqual([
      ['b', 1, []],
    ]);
  });

  it('does nothing for a regroup, which adds sections as well as removing them', () => {
    const plan = planTransitions(
      [sec('a', '1'), sec('b', '2')],
      [sec('x', '1', '2')],
      { collapsedBefore: none, collapsedAfter: none, foldRemovedSections: true }
    );
    expect(plan.ghostSections).toEqual([]);
  });

  it('is off unless the list asks for it', () => {
    const plan = planTransitions([sec('a'), sec('b')], [sec('a')], {
      collapsedBefore: none,
      collapsedAfter: none,
    });
    expect(plan.ghostSections).toEqual([]);
  });
});

describe('planTransitions: a section that leaves with rows in it', () => {
  const opts = {
    collapsedBefore: none,
    collapsedAfter: none,
    trackMoves: true,
    foldRemovedSections: true,
  };

  // "Reschedule all" on Today's Overdue section. The rows have played no exit
  // of their own, so without this the whole section goes in one frame.
  it('folds the rows a bulk action took, with their header', () => {
    const plan = planTransitions(
      [sec('overdue', '1', '2'), sec('other', '3')],
      [sec('other', '3')],
      { ...opts, leaving: new Set(['1', '2']) }
    );
    expect(shape(withGhosts([sec('other', '3')], plan))).toEqual(['overdue:1,2', 'other:3']);
  });

  it('opens a row in its new section while it folds in the old one', () => {
    const after = [sec('other', '3', '1')];
    const plan = planTransitions([sec('overdue', '1'), sec('other', '3')], after, opts);
    expect([...plan.arriving]).toEqual([rowId('other', '1')]);
    expect(shape(withGhosts(after, plan))).toEqual(['overdue:1', 'other:3,1']);
  });

  it('folds only the header when the last row played its own exit', () => {
    const plan = planTransitions([sec('overdue', '1'), sec('other')], [sec('other')], opts);
    expect(shape(withGhosts([sec('other')], plan))).toEqual(['overdue:', 'other:']);
  });

  it('folds the rows that went when some of a bulk action failed', () => {
    const after = [sec('overdue', '2')];
    const plan = planTransitions([sec('overdue', '1', '2')], after, {
      ...opts,
      leaving: new Set(['1', '2']),
    });
    expect(plan.ghostRows.map((g) => g.task.id)).toEqual(['1']);
  });
});

describe('withGhosts', () => {
  it('puts ghost rows back where they stood', () => {
    const plan = planTransitions(before(), afterMove(), {
      collapsedBefore: none,
      collapsedAfter: none,
      trackMoves: true,
    });
    expect(shape(withGhosts(afterMove(), plan))).toEqual(['focus:b,c', 'other:c,d']);
  });

  it('puts several ghost headers back in their order', () => {
    const plan = planTransitions(
      [sec('a'), sec('b'), sec('c'), sec('d')],
      [sec('a'), sec('d')],
      { collapsedBefore: none, collapsedAfter: none, foldRemovedSections: true }
    );
    expect(shape(withGhosts([sec('a'), sec('d')], plan))).toEqual([
      'a:',
      'b:',
      'c:',
      'd:',
    ]);
  });

  it('returns the same array when there is nothing to add', () => {
    const after = [sec('a', '1')];
    expect(withGhosts(after, NO_TRANSITIONS)).toBe(after);
  });

  function before() {
    return [sec('focus', 'a', 'b'), sec('other', 'c', 'd')];
  }
  function afterMove() {
    return [sec('focus', 'b', 'c'), sec('other', 'd')];
  }
});

describe('carryGhosts', () => {
  it('keeps a ghost that is still folding across an unrelated change', () => {
    const earlier = planTransitions([sec('a', '1')], [sec('a')], {
      collapsedBefore: none,
      collapsedAfter: new Set(['a']),
    });
    const carried = carryGhosts(earlier, NO_TRANSITIONS, [sec('a')]);
    expect(carried.ghostRows.map((g) => g.task.id)).toEqual(['1']);
  });

  it('drops a ghost once the real row is back, so it is never drawn twice', () => {
    const earlier = planTransitions([sec('a', '1')], [sec('a')], {
      collapsedBefore: none,
      collapsedAfter: new Set(['a']),
    });
    const carried = carryGhosts(earlier, NO_TRANSITIONS, [sec('a', '1')]);
    expect(carried.ghostRows).toEqual([]);
  });

  it('drops a ghost header once its section is back', () => {
    const earlier = planTransitions([sec('a'), sec('b')], [sec('a')], {
      collapsedBefore: none,
      collapsedAfter: none,
      foldRemovedSections: true,
    });
    expect(carryGhosts(earlier, NO_TRANSITIONS, [sec('a')]).ghostSections).toHaveLength(1);
    expect(carryGhosts(earlier, NO_TRANSITIONS, [sec('a'), sec('b')]).ghostSections).toEqual([]);
  });

  it('drops a ghost whose task is drawn elsewhere, on a list keyed by id alone', () => {
    const earlier = planTransitions([sec('a', '1'), sec('b')], [sec('a'), sec('b')], {
      collapsedBefore: none,
      collapsedAfter: new Set(['a']),
    });
    // A refetch moved task 1 into b while it was still folding out of a.
    const after = [sec('a'), sec('b', '1')];
    expect(carryGhosts(earlier, NO_TRANSITIONS, after).ghostRows).toEqual([]);
    // Keyed per section, the two rows cannot collide, so the ghost stays.
    expect(carryGhosts(earlier, NO_TRANSITIONS, after, true).ghostRows).toHaveLength(1);
  });
});

describe('sameDrawn', () => {
  // The hook sets state during render whenever this says the list changed, so
  // a list that is equal but rebuilt has to read as unchanged. Otherwise
  // every re-run of the render sets state again and React gives up with
  // "Too many re-renders", which is what crashed Today and Upcoming on
  // Android while their task query had not answered yet.
  it('treats two empty lists built separately as the same', () => {
    const build = () => [sec('focus'), sec('other')];
    expect(sameDrawn(build(), build())).toBe(true);
  });

  it('treats a rebuilt list holding the same task objects as the same', () => {
    const one = t('1');
    const two = t('2');
    const build = () => [
      { key: 'a', title: 'A', data: [one, two] },
      { key: 'b', title: 'B', data: [] },
    ];
    expect(sameDrawn(build(), build())).toBe(true);
  });

  it('sees an edited task as a change, even with the same id', () => {
    // A ghost is copied from the previous list, so a stale copy would fold
    // shut showing the old title.
    const before = [{ key: 'a', title: 'A', data: [t('1')] }];
    const after = [{ key: 'a', title: 'A', data: [t('1')] }];
    expect(sameDrawn(before, after)).toBe(false);
  });

  it('sees a row added, removed or moved as a change', () => {
    const one = t('1');
    const two = t('2');
    const base = [{ key: 'a', title: 'A', data: [one, two] }];
    expect(sameDrawn(base, [{ key: 'a', title: 'A', data: [one] }])).toBe(false);
    expect(sameDrawn(base, [{ key: 'a', title: 'A', data: [two, one] }])).toBe(false);
    expect(
      sameDrawn(base, [
        { key: 'a', title: 'A', data: [one] },
        { key: 'b', title: 'B', data: [two] },
      ])
    ).toBe(false);
  });

  it('sees a section added, removed, renamed or reordered as a change', () => {
    const base = [sec('a'), sec('b')];
    expect(sameDrawn(base, [sec('a')])).toBe(false);
    expect(sameDrawn(base, [sec('a'), sec('b'), sec('c')])).toBe(false);
    expect(sameDrawn(base, [sec('b'), sec('a')])).toBe(false);
    expect(
      sameDrawn(base, [sec('a'), { key: 'b', title: 'Tomorrow', data: [] }])
    ).toBe(false);
  });
});
