import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { DEFAULT_DISPLAY, type Project } from "@do-done/shared";
import { DisplayMenu } from "./display-menu";

const project = (id: string, name: string, kind: Project["kind"]) =>
  ({ id, name, kind, color: "#6366f1" }) as Project;

describe("DisplayMenu", () => {
  it("does not offer a shopping list as a project filter", () => {
    render(
      <DisplayMenu
        config={DEFAULT_DISPLAY}
        onChange={vi.fn()}
        onReset={vi.fn()}
        isDefault
        projects={[
          project("work", "Work", "tasks"),
          project("food", "Groceries", "list"),
        ]}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: /display/i }));

    expect(screen.getByRole("button", { name: "Work" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Groceries" })).toBeNull();
  });
});
