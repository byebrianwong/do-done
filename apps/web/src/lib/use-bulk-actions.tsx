"use client";

import { useCallback, useState } from "react";
import type { TaskPriority, UpdateTaskInput } from "@do-done/shared";
import { getClientTasksApi } from "@/lib/supabase/tasks-client";
import { useTaskSelection } from "@/lib/task-selection";
import { useDeleteTasks } from "@/lib/use-delete-tasks";
import { useRowMotion } from "@/lib/row-motion-context";

export interface BulkActions {
  count: number;
  /** True while a bulk write is in flight. */
  pending: boolean;
  setProject: (projectId: string | null) => Promise<void>;
  setPriority: (priority: TaskPriority) => Promise<void>;
  /** Set (or, with null, clear) the do-date on every selected task. */
  schedule: (date: string | null) => Promise<void>;
  complete: () => Promise<void>;
  /** Delete every selected task, with a single undo that recreates them all. */
  remove: () => Promise<void>;
  clear: () => void;
}

/**
 * Bulk mutations bound to the current task selection. Writes go through
 * `TasksApi.bulkUpdate` (which fans out to `update`, so completion stamps
 * `completed_at` and pet feeding still fires per task), then clear the
 * selection and refresh the route. Shared by the floating bar and the
 * right-click bulk menu so both stay behaviourally identical.
 */
export function useBulkActions(): BulkActions {
  const selection = useTaskSelection();
  // Rows a bulk edit moves out of the list fade, and the rest close the gap,
  // the same as for one row. See `row-motion.ts`.
  const motion = useRowMotion();
  // Deleting is the one bulk action with its own gesture and its own undo
  // window, and it is the same one a single row gets — see `useDeleteTasks`.
  const { deleteTasks, pending: deleting } = useDeleteTasks();
  const [writing, setWriting] = useState(false);

  const applyPatch = useCallback(
    async (patch: UpdateTaskInput) => {
      const ids = [...selection.selectedIds];
      if (ids.length === 0) return;
      const end = motion.begin();
      setWriting(true);
      const api = await getClientTasksApi();
      const { error, failedIds } = await api.bulkUpdate(
        ids.map((id) => ({ id, input: patch }))
      );
      setWriting(false);
      if (error) {
        console.error(
          `Bulk update failed for ${failedIds.length}/${ids.length} tasks:`,
          error
        );
      }
      // A partial failure still wrote most of the batch, so clear and refresh
      // either way — bailing early left those writes invisible until a reload.
      selection.clear();
      motion.refresh(end);
    },
    [selection, motion]
  );

  const remove = useCallback(async () => {
    // Snapshot the full task objects *before* clearing: the deleter needs them
    // whole, because undo recreates rather than restores (delete is a hard
    // delete, and there's no server-side trash to un-empty).
    const tasks = selection.getSelectedTasks();
    if (tasks.length === 0) return;
    // Clear first so the bulk bar goes with the rows rather than hanging over
    // the list counting tasks that are on their way out.
    selection.clear();
    await deleteTasks(tasks);
  }, [selection, deleteTasks]);

  return {
    count: selection.count,
    pending: writing || deleting,
    setProject: (projectId) => applyPatch({ project_id: projectId }),
    setPriority: (priority) => applyPatch({ priority }),
    schedule: (date) =>
      applyPatch(date ? { scheduled_date: date } : { scheduled_date: null, scheduled_time: null }),
    complete: () => applyPatch({ status: "done" }),
    remove,
    clear: selection.clear,
  };
}
