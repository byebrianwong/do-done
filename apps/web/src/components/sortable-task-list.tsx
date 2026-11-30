"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  DndContext,
  useSensor,
  useSensors,
  closestCenter,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  ModalAwareMouseSensor,
  ModalAwareTouchSensor,
} from "@/lib/dnd-sensors";
import {
  SortableContext,
  arrayMove,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import type { Task, Project } from "@do-done/shared";
import { getClientTasksApi } from "@/lib/supabase/tasks-client";
import { commitPlacement, placeLocally } from "@/lib/task-order";
import { SortableTaskRow } from "./sortable-task-row";
import { TaskDragOverlay } from "./task-drag-overlay";

export interface SortableTaskListProps {
  tasks: Task[];
  projects?: Project[];
  /**
   * Optional divider className applied between rows; matches the
   * `divide-y` style used elsewhere when not dragging.
   */
  className?: string;
}

export function SortableTaskList({
  tasks,
  projects,
}: SortableTaskListProps) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [items, setItems] = useState(tasks);
  // Id of the row currently being dragged — drives the lifted DragOverlay clone.
  const [activeId, setActiveId] = useState<string | null>(null);
  const activeTask = activeId
    ? items.find((t) => t.id === activeId) ?? null
    : null;
  // Mouse: drag after a 4px move. Touch: drag only after a short press, so a
  // normal vertical swipe scrolls the page instead of reordering.
  const sensors = useSensors(
    useSensor(ModalAwareMouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(ModalAwareTouchSensor, {
      activationConstraint: { delay: 180, tolerance: 8 },
    })
  );

  // Resync local order whenever the server returns a new set of ids.
  const idsKey = tasks.map((t) => t.id).join(",");
  useEffect(() => {
    setItems(tasks);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey]);

  function handleDragStart(e: DragStartEvent) {
    setActiveId(String(e.active.id));
  }

  async function handleDragEnd(e: DragEndEvent) {
    setActiveId(null);
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const oldIndex = items.findIndex((t) => t.id === active.id);
    const newIndex = items.findIndex((t) => t.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    const next = arrayMove(items, oldIndex, newIndex);
    setItems(next);

    const api = await getClientTasksApi();
    // One task moves, next to the row it was dropped beside; every other row
    // keeps its key.
    const movedId = String(active.id);
    const { placement } = placeLocally(items, next.map((t) => t.id), movedId);
    const { error } = placement
      ? await commitPlacement(api, movedId, placement)
      : { error: new Error("The dropped task is not in the list") };
    if (error) {
      console.error("Reorder failed:", error);
      setItems(items);
      return;
    }
    startTransition(() => router.refresh());
  }

  return (
    <DndContext
      id="sortable-task-list-dnd"
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setActiveId(null)}
    >
      <SortableContext
        items={items.map((t) => t.id)}
        strategy={verticalListSortingStrategy}
      >
        <div>
          {items.map((task) => (
            <SortableTaskRow
              key={task.id}
              task={task}
              projects={projects}
              className="border-b border-neutral-100 last:border-b-0 dark:border-neutral-800"
            />
          ))}
        </div>
      </SortableContext>
      <TaskDragOverlay task={activeTask} projects={projects} />
    </DndContext>
  );
}
