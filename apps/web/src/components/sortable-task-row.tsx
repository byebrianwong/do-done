"use client";

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { Project, Task } from "@do-done/shared";
import { TaskItem } from "./task-item";
import { NO_LINK_NAV_WHILE_DRAGGING } from "./linkified-text";

/**
 * How the dragged row's own slot looks while its lifted copy follows the
 * pointer: a dashed, tinted box with the row's content faded inside it. The
 * slot moves to wherever the drop would land, and the rows below it slide down
 * to make room, so this box is what shows the landing spot.
 *
 * An outline rather than a border, so the row's height does not change when
 * the drag starts. The fade is on the children, not the row, so the outline
 * stays at full strength.
 */
export const DRAG_PLACEHOLDER_CLASS =
  "rounded-lg bg-indigo-50/70 outline-1 outline-dashed -outline-offset-1 outline-indigo-300 dark:bg-indigo-500/10 dark:outline-indigo-400/60 [&>*]:opacity-30";

/**
 * One draggable task row, shared by every sortable task list on web.
 *
 * The `style` dnd-kit returns must reach the row's element. It carries the
 * transform that slides the other rows out of the way during a drag. #288
 * dropped it from three of four copies of this row, and dragging then showed
 * no gap opening until the drop. Keeping a single copy is the guard against
 * that happening again.
 */
export function SortableTaskRow({
  task,
  projects,
  hideStatusBadge,
  className = "",
}: {
  task: Task;
  projects?: Project[];
  hideStatusBadge?: boolean;
  /** Extra classes for the row, such as a divider. */
  className?: string;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: task.id });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };
  return (
    <div
      ref={setNodeRef}
      style={style}
      suppressHydrationWarning
      {...attributes}
      {...listeners}
      data-drag-placeholder={isDragging ? "" : undefined}
      className={`group/row flex touch-manipulation items-stretch ${className} ${
        isDragging ? `${NO_LINK_NAV_WHILE_DRAGGING} ${DRAG_PLACEHOLDER_CLASS}` : ""
      }`}
    >
      <DragGrip />
      <div className="min-w-0 flex-1">
        <TaskItem task={task} projects={projects} hideStatusBadge={hideStatusBadge} />
      </div>
    </div>
  );
}

/**
 * The six-dot grip at the row's left edge. Visual only: the drag listeners are
 * on the whole row, and the sensors' 4px distance tells a click from a drag.
 * `className` sets its colour; at rest it appears on row hover.
 */
export function DragGrip({
  className = "text-neutral-300 opacity-0 transition-opacity group-hover/row:opacity-100 dark:text-neutral-700",
}: {
  className?: string;
}) {
  return (
    <div aria-hidden className={`flex w-5 items-center justify-center ${className}`}>
      <svg className="h-3.5 w-3.5" fill="currentColor" viewBox="0 0 20 20">
        <circle cx="7" cy="5" r="1.5" />
        <circle cx="13" cy="5" r="1.5" />
        <circle cx="7" cy="10" r="1.5" />
        <circle cx="13" cy="10" r="1.5" />
        <circle cx="7" cy="15" r="1.5" />
        <circle cx="13" cy="15" r="1.5" />
      </svg>
    </div>
  );
}
