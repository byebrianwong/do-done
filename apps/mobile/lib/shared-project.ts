/**
 * Which project the bulk bar's Move sheet ticks.
 *
 * The sheet ticks the project the selected tasks are in, and only when they are
 * all in the same one. It used to be handed `null` whatever was selected, and
 * `null` means "No project", so that row was ticked for a task that had one.
 */
import type { Task } from '@do-done/shared';

/**
 * The project every task is in: its id, or null when none of them has one.
 *
 * Undefined when there is no single answer, and the sheet then ticks nothing.
 * That is a selection across projects, an empty one, or a task no cache holds
 * (`null` in the list).
 */
export function sharedProjectId(
  tasks: readonly (Pick<Task, 'project_id'> | null)[]
): string | null | undefined {
  const first = tasks[0];
  if (!first) return undefined;
  const id = first.project_id ?? null;
  return tasks.every((t) => t !== null && (t.project_id ?? null) === id) ? id : undefined;
}
