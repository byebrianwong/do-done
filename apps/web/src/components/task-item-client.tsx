"use client";

import dynamic from "next/dynamic";

/**
 * `TaskItem` for a server page that renders one directly.
 *
 * A row compares the task's dates with today, and the server's today is in
 * UTC. Drawn there, a task scheduled for today reads "Overdue" every evening
 * in the Americas until the browser corrects it. The lists avoid this the same
 * way (see sortable-task-list-client.tsx).
 */
export const TaskItem = dynamic(
  () => import("./task-item").then((m) => m.TaskItem),
  {
    ssr: false,
    // The height of a row, so nothing below it jumps when it arrives.
    loading: () => <div className="h-12" aria-hidden />,
  }
);
