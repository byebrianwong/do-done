/**
 * Taking a field edit back, for the Undo on a reschedule or a bulk edit.
 *
 * Pure. `task-queries.ts` does the writing.
 */
import type { Task, UpdateTaskInput } from '@do-done/shared';

/** One edit as it was sent, and the task as it stood before. */
export interface FieldChange {
  before: Task;
  written: UpdateTaskInput;
}

/** The same fields the edit wrote, at the values they had before it. */
export function fieldsBefore({ before, written }: FieldChange): UpdateTaskInput {
  const back: Record<string, unknown> = {};
  for (const key of Object.keys(written)) {
    back[key] = before[key as keyof Task] ?? null;
  }
  return back as UpdateTaskInput;
}

/**
 * The order to send the undo in: parents, then subtasks.
 *
 * Moving a task to another project takes its subtasks with it. If a parent and
 * a subtask from different projects were moved together, the subtask's own
 * undo has to land after its parent's, or the parent's would overwrite it.
 */
export function undoWaves(changes: FieldChange[]): FieldChange[][] {
  if (!changes.some((c) => 'project_id' in c.written)) return [changes];
  const byDepth = new Map<number, FieldChange[]>();
  for (const change of changes) {
    const wave = byDepth.get(change.before.depth) ?? [];
    wave.push(change);
    byDepth.set(change.before.depth, wave);
  }
  return [...byDepth.entries()].sort(([a], [b]) => a - b).map(([, wave]) => wave);
}

/**
 * The tasks whose status the undo still has to put back, given the rows it
 * just wrote.
 *
 * The status ↔ schedule setting can move a task to Next when its date changes,
 * both on the edit and again on the undo. It ignores a status sent in the same
 * write as a date, so the status goes back in a second write of its own.
 */
export function statusRepairs(
  changes: FieldChange[],
  rows: Task[]
): Array<{ id: string; input: UpdateTaskInput }> {
  const before = new Map(changes.map((c) => [c.before.id, c.before.status]));
  return rows.flatMap((row) => {
    const status = before.get(row.id);
    return status && status !== row.status ? [{ id: row.id, input: { status } }] : [];
  });
}

/**
 * What a bulk action's toast says. One task is named; more are counted.
 *
 * `verb` starts the sentence ("Completed") and `rest` ends it ("for tomorrow").
 */
export function bulkMessage(verb: string, titles: string[], rest = ''): string {
  const what =
    titles.length === 1 ? `“${titles[0]}”` : `${titles.length} tasks`;
  return [verb, what, rest].filter(Boolean).join(' ');
}
