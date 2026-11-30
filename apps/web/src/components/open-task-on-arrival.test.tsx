/**
 * The task page opens its own editor as it loads, so a link from "Copy link" or
 * a Google Calendar event lands on the task's details. It must open once: the
 * refresh after an edit re-renders the page with a new task object, and that
 * must not bring back an editor the user just closed.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render } from "@testing-library/react";
import type { Task } from "@do-done/shared";
import { OpenTaskProvider, useOpenTask } from "@/lib/open-task";
import { OpenTaskOnArrival } from "./open-task-on-arrival";
import { makeTask } from "./__stories__/mocks";

vi.mock("next/navigation", () => ({
  usePathname: () => "/task/task-1",
}));
vi.mock("@/lib/supabase/tasks-client", () => ({
  getClientTasksApi: async () => ({
    getById: async () => ({ data: null, error: null }),
  }),
}));

const TASK = makeTask({ id: "task-1", title: "Buy milk" }) as Task;

let editor: ReturnType<typeof useOpenTask> = null;
function Probe() {
  editor = useOpenTask();
  return null;
}

function page(task: Task) {
  return (
    <OpenTaskProvider>
      <Probe />
      <OpenTaskOnArrival task={task} />
    </OpenTaskProvider>
  );
}

beforeEach(() => {
  editor = null;
  window.history.replaceState(null, "", "/task/task-1");
});

describe("OpenTaskOnArrival", () => {
  it("opens the editor on the page's task without a history entry", () => {
    const before = window.history.length;
    render(page(TASK));
    expect(editor?.task?.id).toBe("task-1");
    expect(window.history.length).toBe(before);
  });

  it("does not reopen after a close and a refresh", () => {
    const { rerender } = render(page(TASK));
    act(() => editor!.close());
    expect(editor?.task).toBeNull();

    // The refresh after the editor's save hands the page a new task object.
    rerender(page({ ...TASK, status: "done" }));
    expect(editor?.task).toBeNull();
  });

  it("does nothing outside the provider", () => {
    expect(() => render(<OpenTaskOnArrival task={TASK} />)).not.toThrow();
  });
});
