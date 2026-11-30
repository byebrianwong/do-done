import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Task } from "@do-done/shared";

// What dnd-kit hands a row mid-drag. The test checks the row puts it on screen.
const sortable = {
  attributes: { role: "button", "aria-roledescription": "sortable" },
  listeners: {},
  setNodeRef: vi.fn(),
  transform: null as null | { x: number; y: number; scaleX: number; scaleY: number },
  transition: undefined as string | undefined,
  isDragging: false,
};

vi.mock("@dnd-kit/sortable", () => ({ useSortable: () => sortable }));
vi.mock("./task-item", () => ({
  TaskItem: ({ task }: { task: Task }) => <span>{task.title}</span>,
}));

import { SortableTaskRow } from "./sortable-task-row";

const task = { id: "t1", title: "Buy milk" } as Task;

function row() {
  return screen.getByText("Buy milk").closest("[aria-roledescription]") as HTMLElement;
}

describe("SortableTaskRow", () => {
  beforeEach(() => {
    sortable.transform = null;
    sortable.transition = undefined;
    sortable.isDragging = false;
  });

  // #288 deleted `style={style}` from three copies of this row. dnd-kit kept
  // computing where the rows should slide, and nothing moved until the drop.
  it("applies dnd-kit's transform, so other rows slide aside during a drag", () => {
    sortable.transform = { x: 0, y: 48, scaleX: 1, scaleY: 1 };
    sortable.transition = "transform 200ms ease";
    render(<SortableTaskRow task={task} />);

    expect(row().style.transform).toBe("translate3d(0px, 48px, 0) scaleX(1) scaleY(1)");
    expect(row().style.transition).toBe("transform 200ms ease");
  });

  it("draws the dragged row's slot as a dashed placeholder", () => {
    sortable.isDragging = true;
    render(<SortableTaskRow task={task} />);

    expect(row().hasAttribute("data-drag-placeholder")).toBe(true);
    expect(row().className).toContain("outline-dashed");
  });

  it("is a plain row when it is not the one being dragged", () => {
    render(<SortableTaskRow task={task} className="border-b" />);

    expect(row().hasAttribute("data-drag-placeholder")).toBe(false);
    expect(row().className).not.toContain("outline-dashed");
    expect(row().className).toContain("border-b");
  });
});
