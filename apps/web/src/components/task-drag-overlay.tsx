"use client";

import {
  DragOverlay,
  defaultDropAnimationSideEffects,
  type DropAnimation,
} from "@dnd-kit/core";
import type { Project, Task } from "@do-done/shared";
import { TaskItem } from "./task-item";
import { DragGrip } from "./sortable-task-row";

// Keep the in-list placeholder faded while the lifted clone animates back into
// place on drop, so there's never a frame where both the row and the overlay
// read at full strength.
const dropAnimation: DropAnimation = {
  sideEffects: defaultDropAnimationSideEffects({
    styles: { active: { opacity: "0.4" } },
  }),
};

/**
 * The "lifted" clone that tracks the cursor during a drag. dnd-kit renders it
 * in a portal and sizes it to the row being dragged, so it sits over the list
 * 1:1 — just elevated (shadow + ring) and slightly translucent so it clearly
 * reads as picked-up. Pass the task currently under the cursor (or null when
 * nothing is being dragged).
 *
 * Mirrors the `SortableTaskRow` layout (grip + TaskItem) so the floating copy looks
 * identical to the source row.
 */
export function TaskDragOverlay({
  task,
  projects,
  hideStatusBadge,
}: {
  task: Task | null;
  projects?: Project[];
  hideStatusBadge?: boolean;
}) {
  return (
    <DragOverlay dropAnimation={dropAnimation}>
      {task ? (
        <div className="flex cursor-grabbing items-stretch rounded-lg bg-white opacity-90 shadow-xl shadow-black/10 ring-1 ring-black/5 dark:bg-neutral-900 dark:shadow-black/40 dark:ring-white/10">
          <DragGrip className="text-neutral-400 dark:text-neutral-500" />
          <div className="min-w-0 flex-1">
            <TaskItem task={task} projects={projects} hideStatusBadge={hideStatusBadge} />
          </div>
        </div>
      ) : null}
    </DragOverlay>
  );
}
