"use client";

import { useEffect, useRef } from "react";
import type { Task } from "@do-done/shared";
import { useOpenTask } from "@/lib/open-task";

/**
 * Opens the editor on a task as soon as its own page loads.
 *
 * `/task/<id>` is where every outside link lands: "Copy link", and the link in
 * each Google Calendar event. Someone following one wants the task's details,
 * and those live in the editor, so the page opens it instead of showing a
 * single row to click. Closing the editor leaves the page with that row.
 *
 * It opens once per task id. A router refresh after an edit re-renders the
 * page with a new task object, and that must not reopen an editor the user
 * just closed. It adds no history entry, so Back leaves the page.
 */
export function OpenTaskOnArrival({ task }: { task: Task }) {
  // `open` is stable for the provider's lifetime. Null outside the provider
  // (Storybook, tests), where there is no app-wide editor to open.
  const open = useOpenTask()?.open;
  const openedFor = useRef<string | null>(null);
  const latest = useRef(task);
  useEffect(() => {
    latest.current = task;
  }, [task]);

  useEffect(() => {
    if (!open || openedFor.current === task.id) return;
    openedFor.current = task.id;
    open(latest.current, { replace: true });
  }, [task.id, open]);

  return null;
}
