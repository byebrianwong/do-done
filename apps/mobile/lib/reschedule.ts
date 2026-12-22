/**
 * What rescheduling a task writes. The swipe, the bulk bar, "Reschedule all"
 * and a drag out of Overdue all build their patch here.
 */
import { shortDayLabel, type Task, type UpdateTaskInput } from '@do-done/shared';

/**
 * Move a task to `date`. A deadline that would then be in the past moves with
 * it. Left behind, it would keep the task overdue, so the reschedule would look
 * as if it had not worked.
 */
export function rescheduleInput(
  task: Pick<Task, 'deadline_date'> | undefined,
  date: string
): UpdateTaskInput {
  const input: UpdateTaskInput = { scheduled_date: date };
  if (task?.deadline_date && task.deadline_date < date) input.deadline_date = date;
  return input;
}

/** A day as it reads after "for": "today", "tomorrow", "Fri, Jan 2". */
export function dayPhrase(date: string, now: Date = new Date()): string {
  const label = shortDayLabel(date, now);
  return label === 'Today' || label === 'Tomorrow' ? label.toLowerCase() : label;
}
