import { describe, it, expect, vi, beforeEach } from "vitest";
import { cleanup, render, screen, fireEvent, within } from "@testing-library/react";
import { TASK_DESCRIPTION_MAX_LENGTH } from "@do-done/shared";
import { TaskEditModalV2 } from "./task-edit-modal-v2";
import { makeTask, SAMPLE_PROJECTS } from "./__stories__/mocks";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

// Captured so individual tests can assert which field the pickers wrote.
// `subtasks` is mutable so a test can stock the subtask list the modal loads.
const { setFieldSpy, subtasks, saveState, retrySpy } = vi.hoisted(() => ({
  setFieldSpy: vi.fn(),
  subtasks: { current: [] as unknown[] },
  retrySpy: vi.fn(),
  // What the autosave hook reports back. Mutable so a test can put the editor
  // into a failed-save state without a backend.
  saveState: {
    current: {
      status: "idle" as string,
      lastError: null as Error | null,
      fieldErrors: {} as Record<string, string>,
      hasUnsavedWork: false,
    },
  },
}));

// The modal autosaves and loads calendar busyness; stub the data layer so we
// can assert its responsive container without a backend.
vi.mock("@do-done/api-client", () => ({
  useAutoSaveTask: (task: unknown) => ({
    task,
    setField: setFieldSpy,
    undoAll: vi.fn(),
    hasChanges: false,
    lastSavedAt: null,
    isSaving: false,
    retry: retrySpy,
    ...saveState.current,
  }),
  // The editor's Places section loads its own links; an empty set keeps it
  // out of the way of what these tests are actually about.
  LocationsApi: class {
    async getTaskLocations() {
      return { data: [], error: null };
    }
    async list() {
      return { data: [], error: null };
    }
  },
  // The editor's attachments section loads its own rows; an empty list keeps
  // it out of the way of what these tests are actually about.
  AttachmentsApi: class {
    async list() {
      return { data: [], error: null };
    }
    async signedUrls() {
      return { data: new Map<string, string>(), error: null };
    }
  },
  TasksApi: class {
    async listSubtasks() {
      return { data: subtasks.current };
    }
    async update() {
      return { data: null, error: null };
    }
    async delete() {
      return { error: null };
    }
    async create() {
      return { data: null, error: null };
    }
  },
}));

beforeEach(() => {
  setFieldSpy.mockClear();
  retrySpy.mockClear();
  subtasks.current = [];
  saveState.current = {
    status: "idle",
    lastError: null,
    fieldErrors: {},
    hasUnsavedWork: false,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ days: [] }),
    }))
  );
});

// Local YYYY-MM-DD `days` from today — mirrors the component's own date math.
function isoFromToday(days: number): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getCard(container: HTMLElement): HTMLElement {
  // The card is the inner panel (child of the fixed overlay).
  const overlay = container.firstElementChild as HTMLElement;
  return overlay.firstElementChild as HTMLElement;
}

describe("TaskEditModalV2 — fits and scrolls on small screens", () => {
  it("caps the modal height to the viewport and lays it out as a flex column", () => {
    const { container } = render(
      <TaskEditModalV2 task={makeTask()} open onClose={vi.fn()} />
    );
    const card = getCard(container);
    expect(card.className).toContain("max-h-[calc(100dvh-1.5rem)]");
    expect(card.className).toContain("flex-col");
  });

  it("makes the body scrollable so long content isn't cut off on a phone", () => {
    const { container } = render(
      <TaskEditModalV2 task={makeTask()} open onClose={vi.fn()} />
    );
    expect(container.innerHTML).toContain("overflow-y-auto");
  });

  it("renders the editable title input (core functionality)", () => {
    render(<TaskEditModalV2 task={makeTask({ title: "Edit me" })} open onClose={vi.fn()} />);
    expect(
      screen.getByPlaceholderText(/Task title or \/command/i)
    ).toBeInTheDocument();
  });

  it("renders nothing when closed", () => {
    const { container } = render(
      <TaskEditModalV2 task={makeTask()} open={false} onClose={vi.fn()} />
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe("Priority", () => {
  // The chip on the banner opens a list of named ranks. The list replaced a
  // four-bar meter, where a click could land between columns and a click on
  // the rank the task already had was read as "clear".
  function openPriorityList(priority: "p1" | "p2" | "p3" | "p4") {
    render(
      <TaskEditModalV2 task={makeTask({ priority })} open onClose={vi.fn()} />
    );
    fireEvent.click(screen.getByLabelText(/^Priority: /));
    return within(screen.getByRole("listbox", { name: "Priority options" }));
  }

  it("names every rank on the banner, not only the urgent two", () => {
    render(
      <TaskEditModalV2
        task={makeTask({ priority: "p4" })}
        open
        onClose={vi.fn()}
      />
    );
    expect(screen.getByLabelText("Priority: Low")).toHaveTextContent(
      "Low priority"
    );
  });

  it("picking a different rank writes it", () => {
    const list = openPriorityList("p2");
    fireEvent.click(list.getByText("Urgent"));
    expect(setFieldSpy).toHaveBeenCalledWith("priority", "p1");
  });

  it("re-picking the rank the task already has leaves it there", () => {
    const list = openPriorityList("p2");
    fireEvent.click(list.getByText("High"));
    expect(setFieldSpy).toHaveBeenCalledWith("priority", "p2");
  });
});

describe("Size bar", () => {
  function renderBar(minutes: number | null) {
    render(
      <TaskEditModalV2
        task={makeTask({ duration_minutes: minutes })}
        open
        onClose={vi.fn()}
      />
    );
    return within(screen.getByRole("group", { name: "Size" }));
  }

  // jsdom has no PointerEvent, so `pointerType` has to be set by hand.
  function hover(el: HTMLElement, pointerType = "mouse") {
    const event = new MouseEvent("pointerover", { bubbles: true });
    Object.defineProperty(event, "pointerType", { value: pointerType });
    fireEvent(el, event);
  }

  it("names the size it's showing, and offers one when there isn't", () => {
    renderBar(120);
    expect(screen.getByLabelText("Estimate: Medium · 2h")).toBeInTheDocument();
  });

  it("draws the clock beside the words, and none when there is no size", () => {
    renderBar(120);
    const words = screen.getByLabelText("Estimate: Medium · 2h");
    expect(words.querySelector("svg")).not.toBeNull();
    cleanup();
    renderBar(null);
    expect(
      screen.getByLabelText("Set an estimate").querySelector("svg")
    ).toBeNull();
  });

  it("clicking a segment sets that size", () => {
    const bar = renderBar(null);
    expect(screen.getByLabelText("Set an estimate")).toBeInTheDocument();
    fireEvent.click(bar.getByLabelText("Small, 1 hr"));
    expect(setFieldSpy).toHaveBeenCalledWith("duration_minutes", 60);
  });

  it("clicking the size the task already has changes nothing", () => {
    const bar = renderBar(60);
    fireEvent.click(bar.getByLabelText("Small, 1 hr"));
    expect(setFieldSpy).not.toHaveBeenCalled();
  });

  it("hovering names the segment without changing the value shown", () => {
    const bar = renderBar(60);
    expect(screen.queryByRole("tooltip")).toBeNull();
    hover(bar.getByLabelText("Large, 4 hrs"));
    expect(screen.getByRole("tooltip")).toHaveTextContent("Large · 4 hrs");
    expect(screen.getByLabelText("Estimate: Small · 1h")).toBeInTheDocument();
    expect(setFieldSpy).not.toHaveBeenCalled();
  });

  it("a tap leaves no label behind", () => {
    const bar = renderBar(60);
    hover(bar.getByLabelText("Large, 4 hrs"), "touch");
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  function openList(minutes: number | null) {
    renderBar(minutes);
    fireEvent.click(
      screen.getByLabelText(minutes ? /^Estimate: / : "Set an estimate")
    );
    return within(screen.getByRole("listbox", { name: "Estimate options" }));
  }

  it("the size in words opens the full list", () => {
    const list = openList(null);
    fireEvent.click(list.getByText("2 hrs"));
    expect(setFieldSpy).toHaveBeenCalledWith("duration_minutes", 120);
  });

  it("clearing is a row of its own", () => {
    const list = openList(120);
    fireEvent.click(list.getByText("No estimate"));
    expect(setFieldSpy).toHaveBeenCalledWith("duration_minutes", null);
  });

  it("offers no clear row when there is nothing to clear", () => {
    const list = openList(null);
    expect(list.queryByText("No estimate")).toBeNull();
  });
});

describe("Sections with nothing in them", () => {
  it("take no room until the footer's button opens them", () => {
    render(
      <TaskEditModalV2
        task={makeTask({ description: null })}
        open
        onClose={vi.fn()}
      />
    );
    expect(screen.queryByLabelText("Notes")).toBeNull();
    expect(screen.queryByRole("group", { name: "Subtasks" })).toBeNull();
    expect(screen.queryByText("Places")).toBeNull();

    fireEvent.click(screen.getByLabelText("Add subtask"));
    expect(document.activeElement).toBe(
      screen.getByPlaceholderText("Subtask title…")
    );
    fireEvent.click(screen.getByLabelText("Add place"));
    expect(screen.getByText("Places")).toBeInTheDocument();
  });

  it("puts an empty note away again when it loses focus", () => {
    render(
      <TaskEditModalV2
        task={makeTask({ description: null })}
        open
        onClose={vi.fn()}
      />
    );
    fireEvent.click(screen.getByLabelText("Add note"));
    const note = screen.getByLabelText("Notes");
    expect(document.activeElement).toBe(note);
    fireEvent.blur(note);
    expect(screen.queryByLabelText("Notes")).toBeNull();
  });

  it("shows where a file will go while one is dragged over the card", () => {
    const { container } = render(
      <TaskEditModalV2 task={makeTask()} open onClose={vi.fn()} />
    );
    const card = getCard(container);
    const well = screen.getByText(/Attach a file/).closest(".hidden");
    expect(well).not.toBeNull();

    // Text dragged into the title is not a file.
    fireEvent.dragEnter(card, { dataTransfer: { types: ["text/plain"] } });
    expect(screen.getByText(/Attach a file/).closest(".hidden")).not.toBeNull();

    fireEvent.dragEnter(card, { dataTransfer: { types: ["Files"] } });
    expect(screen.getByText(/Attach a file/).closest(".hidden")).toBeNull();
    fireEvent.dragLeave(card, { dataTransfer: { types: ["Files"] } });
    expect(screen.getByText(/Attach a file/).closest(".hidden")).not.toBeNull();
  });

  it("offers no subtask on a task the database won't let have one", () => {
    render(
      <TaskEditModalV2 task={makeTask({ depth: 2 })} open onClose={vi.fn()} />
    );
    expect(screen.queryByLabelText("Add subtask")).toBeNull();
  });
});

describe("Calendar strip", () => {
  it("is two whole weeks from Sunday, with the days already gone disabled", () => {
    const { container } = render(
      <TaskEditModalV2
        task={makeTask({ scheduled_date: null })}
        open
        onClose={vi.fn()}
      />
    );
    const days = [...container.querySelectorAll<HTMLButtonElement>("[data-date]")];
    expect(days).toHaveLength(14);
    const sinceSunday = new Date().getDay();
    expect(days[0]!.dataset.date).toBe(isoFromToday(-sinceSunday));
    expect(days.at(-1)!.dataset.date).toBe(isoFromToday(13 - sinceSunday));
    expect(days.filter((d) => d.disabled)).toHaveLength(sinceSunday);
    for (const d of days) {
      expect(d.disabled).toBe(d.dataset.date! < isoFromToday(0));
    }
  });

  it("swaps to whole months and back", () => {
    render(<TaskEditModalV2 task={makeTask()} open onClose={vi.fn()} />);
    fireEvent.click(screen.getByText("More dates"));
    expect(screen.getByText("scroll for more")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Fewer dates"));
    expect(screen.queryByText("scroll for more")).toBeNull();
  });
});

describe("Status", () => {
  it("sits on the title's line rather than in a band of its own", () => {
    render(
      <TaskEditModalV2
        task={makeTask({ status: "in_progress" })}
        open
        onClose={vi.fn()}
      />
    );
    // The caps "STATUS" caption went with the band; the chip names the value.
    expect(screen.queryByText("Status")).toBeNull();
    fireEvent.click(screen.getByLabelText("Status: In progress"));
    const list = within(
      screen.getByRole("listbox", { name: "Status options" })
    );
    fireEvent.click(list.getByText("Done"));
    expect(setFieldSpy).toHaveBeenCalledWith("status", "done");
  });
});

describe("The date line", () => {
  function renderScheduled(scheduled_date: string | null) {
    render(
      <TaskEditModalV2
        task={makeTask({ scheduled_date, scheduled_time: null })}
        open
        onClose={vi.fn()}
      />
    );
  }

  it("offers a time and a deadline, and no 'Next week' quick pick", () => {
    renderScheduled(isoFromToday(0));
    expect(screen.getByText("Add time")).toBeInTheDocument();
    expect(screen.getByText("Deadline")).toBeInTheDocument();
    // The date it offered is a cell in the grid below, labelled "next wk".
    expect(screen.queryByText("Next week")).toBeNull();
  });

  it("offers a time only once there's a day to hang it off", () => {
    renderScheduled(null);
    expect(screen.queryByText("Add time")).toBeNull();
  });
});

describe("Repeat", () => {
  function openRepeat(recurrence_rule: string | null) {
    render(
      <TaskEditModalV2
        task={makeTask({ scheduled_date: isoFromToday(0), recurrence_rule })}
        open
        onClose={vi.fn()}
      />
    );
    fireEvent.click(
      screen.getByLabelText(recurrence_rule ? /^Repeats: / : "Repeat")
    );
    return within(screen.getByRole("listbox", { name: "Repeat options" }));
  }

  it("names the rule the task repeats on", () => {
    render(
      <TaskEditModalV2
        task={makeTask({ recurrence_rule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" })}
        open
        onClose={vi.fn()}
      />
    );
    expect(screen.getByLabelText("Repeats: Weekdays")).toBeInTheDocument();
  });

  it("picking a preset writes its rule", () => {
    const list = openRepeat(null);
    fireEvent.click(list.getByText("Weekly"));
    expect(setFieldSpy).toHaveBeenCalledWith("recurrence_rule", "FREQ=WEEKLY");
    // The list closes once a choice is made.
    expect(screen.queryByRole("listbox", { name: "Repeat options" })).toBeNull();
  });

  it("'Does not repeat' clears the rule", () => {
    const list = openRepeat("FREQ=DAILY");
    fireEvent.click(list.getByText("Does not repeat"));
    expect(setFieldSpy).toHaveBeenCalledWith("recurrence_rule", null);
  });

  it("re-picking the current rule writes nothing", () => {
    const list = openRepeat("FREQ=DAILY");
    fireEvent.click(list.getByText("Daily"));
    expect(setFieldSpy).not.toHaveBeenCalledWith(
      "recurrence_rule",
      expect.anything()
    );
  });

  it("shows a rule that is not a preset as the selected row", () => {
    const list = openRepeat("FREQ=WEEKLY;BYDAY=MO,FR");
    const selected = list.getByRole("option", { selected: true });
    expect(selected).toHaveTextContent("Mon, Fri");
  });

  it("focuses the selected row on open and Escape returns focus to the button", () => {
    const onClose = vi.fn();
    render(
      <TaskEditModalV2
        task={makeTask({ recurrence_rule: "FREQ=MONTHLY" })}
        open
        onClose={onClose}
      />
    );
    fireEvent.click(screen.getByLabelText("Repeats: Monthly"));
    const list = within(
      screen.getByRole("listbox", { name: "Repeat options" })
    );
    expect(document.activeElement).toBe(
      list.getByRole("option", { selected: true })
    );
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("listbox", { name: "Repeat options" })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByLabelText("Repeats: Monthly")
    );
    // Esc closed the list, not the editor under it.
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("Project cover", () => {
  it("offers a way to file an unfiled task rather than hiding the banner", () => {
    render(
      <TaskEditModalV2
        task={makeTask({ project_id: null })}
        open
        onClose={vi.fn()}
      />
    );
    expect(screen.getByLabelText("Set project")).toBeInTheDocument();
  });
});

describe("Deadline quick picks", () => {
  function openDeadlinePopover(): HTMLElement {
    render(
      <TaskEditModalV2
        task={makeTask({ scheduled_date: isoFromToday(0), deadline_date: null })}
        open
        onClose={vi.fn()}
      />
    );
    fireEvent.click(screen.getByTitle("Set deadline"));
    return screen.getByRole("dialog", { name: "Deadline" });
  }

  it("offers the common deadlines plus a specific-date input", () => {
    const el = openDeadlinePopover();
    const dialog = within(el);
    // "Same as task date" only appears because the task has a scheduled_date.
    expect(dialog.getByText("Same as task date")).toBeInTheDocument();
    expect(dialog.getByText("Tomorrow")).toBeInTheDocument();
    expect(dialog.getByText("This weekend")).toBeInTheDocument();
    expect(dialog.getByText("Next week")).toBeInTheDocument();
    // The "specific date" escape hatch is still present below the quick picks.
    expect(dialog.getByText("or a specific date")).toBeInTheDocument();
    expect(el.querySelector('input[type="date"]')).not.toBeNull();
  });

  it("writes the resolved date when a quick pick is tapped", () => {
    const dialog = within(openDeadlinePopover());
    fireEvent.click(dialog.getByText("Tomorrow"));
    expect(setFieldSpy).toHaveBeenCalledWith("deadline_date", isoFromToday(1));
  });

  it("'Same as task date' mirrors the task's scheduled_date", () => {
    const dialog = within(openDeadlinePopover());
    fireEvent.click(dialog.getByText("Same as task date"));
    expect(setFieldSpy).toHaveBeenCalledWith("deadline_date", isoFromToday(0));
  });

  it("omits 'Same as task date' when the task has no scheduled_date", () => {
    render(
      <TaskEditModalV2
        task={makeTask({ scheduled_date: null })}
        open
        onClose={vi.fn()}
      />
    );
    // No scheduled_date → no Time field and no "Same as task date" affordance, but
    // the deadline button still opens; the deadline field lives in the action row
    // regardless.
    fireEvent.click(screen.getByTitle("Set deadline"));
    const dialog = within(screen.getByRole("dialog", { name: "Deadline" }));
    expect(dialog.queryByText("Same as task date")).not.toBeInTheDocument();
    expect(dialog.getByText("Tomorrow")).toBeInTheDocument();
  });
});

describe("Do-time quick scroll", () => {
  function openTimePopover() {
    render(
      <TaskEditModalV2
        task={makeTask({ scheduled_date: isoFromToday(0), scheduled_time: null })}
        open
        onClose={vi.fn()}
      />
    );
    fireEvent.click(screen.getByTitle("Set a time"));
    return within(screen.getByRole("dialog", { name: "Do time" }));
  }

  it("shows half-hour slots and a hidden precise-time escape hatch", () => {
    const dialog = openTimePopover();
    // A couple of half-hour slots that always exist.
    expect(dialog.getByText("12:00 PM")).toBeInTheDocument();
    expect(dialog.getByText("9:30 AM")).toBeInTheDocument();
    // The precise input is collapsed behind a toggle.
    expect(dialog.getByText(/Specific time/)).toBeInTheDocument();
    expect(dialog.queryByDisplayValue("")).toBeNull();
  });

  it("writes scheduled_time when a slot is tapped", () => {
    const dialog = openTimePopover();
    fireEvent.click(dialog.getByText("12:00 PM"));
    expect(setFieldSpy).toHaveBeenCalledWith("scheduled_time", "12:00");
  });

  it("reveals a native time input when 'Specific time' is expanded", () => {
    const dialog = openTimePopover();
    fireEvent.click(dialog.getByText(/Specific time/));
    const input = dialog.getByDisplayValue("") as HTMLInputElement;
    expect(input.type).toBe("time");
  });
});

describe("Notes", () => {
  it("renders URLs in saved notes as links", () => {
    render(
      <TaskEditModalV2
        task={makeTask({ description: "Spec: https://example.com/spec" })}
        open
        onClose={vi.fn()}
      />
    );
    const link = screen.getByRole("link", { name: "https://example.com/spec" });
    expect(link).toHaveAttribute("href", "https://example.com/spec");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("swaps to the textarea when the notes are clicked", () => {
    render(
      <TaskEditModalV2
        task={makeTask({ description: "Spec: https://example.com/spec" })}
        open
        onClose={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole("textbox", { name: "Notes" }));
    expect(
      screen.getByDisplayValue("Spec: https://example.com/spec")
    ).toBeInTheDocument();
  });

  it("stays in the read view when a link inside it takes focus", () => {
    // focusin bubbles, so an unguarded onFocus on the box would unmount the
    // read view as the anchor focuses — killing the click that follows it.
    render(
      <TaskEditModalV2
        task={makeTask({ description: "Spec: https://example.com/spec" })}
        open
        onClose={vi.fn()}
      />
    );
    fireEvent.focusIn(screen.getByRole("link"));
    expect(screen.queryByDisplayValue(/example\.com/)).toBeNull();
    expect(screen.getByRole("link")).toBeInTheDocument();
  });

  it("keeps line breaks in the read view", () => {
    render(
      <TaskEditModalV2
        task={makeTask({ description: "one\ntwo" })}
        open
        onClose={vi.fn()}
      />
    );
    expect(screen.getByRole("textbox", { name: "Notes" }).className).toContain(
      "whitespace-pre-wrap"
    );
  });
  it("caps the notes at the length the DB will accept", () => {
    render(
      <TaskEditModalV2
        task={makeTask({ description: null })}
        open
        onClose={vi.fn()}
      />
    );
    fireEvent.click(screen.getByLabelText("Add note"));
    expect(screen.getByLabelText("Notes")).toHaveAttribute(
      "maxlength",
      String(TASK_DESCRIPTION_MAX_LENGTH)
    );
  });

  it("stays quiet about the limit until it's actually in reach", () => {
    render(
      <TaskEditModalV2
        task={makeTask({ description: null })}
        open
        onClose={vi.fn()}
      />
    );
    fireEvent.click(screen.getByLabelText("Add note"));
    expect(screen.queryByText(/characters left/)).toBeNull();
  });

  it("counts down as the notes approach the limit", () => {
    render(
      <TaskEditModalV2
        task={makeTask({
          description: "x".repeat(TASK_DESCRIPTION_MAX_LENGTH - 500),
        })}
        open
        onClose={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole("textbox", { name: "Notes" }));
    expect(screen.getByText("500 characters left")).toBeInTheDocument();
  });

  it("says so plainly once the notes are full, rather than just going silent", () => {
    render(
      <TaskEditModalV2
        task={makeTask({ description: "x".repeat(TASK_DESCRIPTION_MAX_LENGTH) })}
        open
        onClose={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole("textbox", { name: "Notes" }));
    expect(screen.getByText("Notes are full")).toBeInTheDocument();
  });

  // `maxLength` bounds typing and pasting but never truncates a value handed in
  // as a prop, so an already-oversized row must read "full" rather than count
  // down into negatives.
  it("doesn't count past zero on notes that are already over the limit", () => {
    render(
      <TaskEditModalV2
        task={makeTask({
          description: "x".repeat(TASK_DESCRIPTION_MAX_LENGTH + 40),
        })}
        open
        onClose={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole("textbox", { name: "Notes" }));
    expect(screen.getByText("Notes are full")).toBeInTheDocument();
    expect(screen.queryByText(/-\d+ characters left/)).toBeNull();
  });
});

describe("Subtask rows", () => {
  it("renders URLs in a subtask title as links", async () => {
    subtasks.current = [
      makeTask({ id: "sub-1", title: "Read https://example.com/rfc/42" }),
    ];
    render(<TaskEditModalV2 task={makeTask()} open onClose={vi.fn()} />);
    const link = await screen.findByRole("link", {
      name: "https://example.com/rfc/42",
    });
    expect(link).toHaveAttribute("href", "https://example.com/rfc/42");
    // An <a> inside a <button> is invalid HTML and browsers handle it
    // inconsistently — the title must not be a button any more.
    expect(link.closest("button")).toBeNull();
  });

  it("keeps a keyboard route to 'open' now that the title isn't a button", async () => {
    subtasks.current = [
      makeTask({ id: "sub-1", title: "Read https://example.com/rfc/42" }),
    ];
    render(<TaskEditModalV2 task={makeTask()} open onClose={vi.fn()} />);
    const open = await screen.findByRole("button", {
      name: "Open Read https://example.com/rfc/42",
    });
    // Hover-only reveal would strand keyboard users on an invisible control.
    expect(open.className).toContain("focus-visible:opacity-100");
  });
});

describe("Title `#token` shortcuts", () => {
  function typeTitle(value: string) {
    render(<TaskEditModalV2 task={makeTask({ title: "" })} open onClose={vi.fn()} />);
    const input = screen.getByPlaceholderText("Task title or /command…");
    fireEvent.change(input, { target: { value } });
    return input;
  }

  it("absorbs a space-terminated #xs into the estimate", () => {
    typeTitle("buy toothpaste #xs ");
    expect(setFieldSpy).toHaveBeenCalledWith("duration_minutes", 30);
    expect(setFieldSpy).toHaveBeenCalledWith("title", "buy toothpaste");
  });

  it("leaves a partial #token alone while the user is still typing", () => {
    // `#x` must not be absorbed on the way to `#xs`.
    typeTitle("buy toothpaste #x");
    expect(setFieldSpy).toHaveBeenCalledWith("title", "buy toothpaste #x");
    expect(setFieldSpy).not.toHaveBeenCalledWith("duration_minutes", 30);
  });

  it("absorbs a trailing #xs on blur, with no trailing space", () => {
    // The reported bug: typing "buy toothpaste #xs" and stopping left the
    // token in the title verbatim, because a space was the only terminator.
    const input = typeTitle("buy toothpaste #xs");
    setFieldSpy.mockClear();
    fireEvent.blur(input, { target: { value: "buy toothpaste #xs" } });
    expect(setFieldSpy).toHaveBeenCalledWith("duration_minutes", 30);
    expect(setFieldSpy).toHaveBeenCalledWith("title", "buy toothpaste");
  });

  it("absorbs a trailing #p1 on Enter as a priority, not a tag", () => {
    const input = typeTitle("ship widget #p1");
    setFieldSpy.mockClear();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(setFieldSpy).toHaveBeenCalledWith("priority", "p1");
    expect(setFieldSpy).toHaveBeenCalledWith("title", "ship widget");
    expect(setFieldSpy).not.toHaveBeenCalledWith("tags", ["p1"]);
  });

  it("absorbs a trailing #tag on blur", () => {
    const input = typeTitle("email bob #work");
    setFieldSpy.mockClear();
    fireEvent.blur(input, { target: { value: "email bob #work" } });
    expect(setFieldSpy).toHaveBeenCalledWith("tags", ["work"]);
    expect(setFieldSpy).toHaveBeenCalledWith("title", "email bob");
  });

  it("files a #token naming one of the modal's projects, instead of tagging it", () => {
    render(
      <TaskEditModalV2
        task={makeTask({ title: "" })}
        open
        onClose={vi.fn()}
        projects={SAMPLE_PROJECTS}
      />
    );
    const input = screen.getByPlaceholderText("Task title or /command…");
    fireEvent.change(input, { target: { value: "email bob #engineering " } });
    expect(setFieldSpy).toHaveBeenCalledWith("project_id", "proj-1");
    expect(setFieldSpy).not.toHaveBeenCalledWith("tags", ["engineering"]);
    expect(setFieldSpy).toHaveBeenCalledWith("title", "email bob");
  });

  it("still tags a #token that names no project", () => {
    render(
      <TaskEditModalV2
        task={makeTask({ title: "" })}
        open
        onClose={vi.fn()}
        projects={SAMPLE_PROJECTS}
      />
    );
    const input = screen.getByPlaceholderText("Task title or /command…");
    fireEvent.change(input, { target: { value: "email bob #work " } });
    expect(setFieldSpy).toHaveBeenCalledWith("tags", ["work"]);
  });

  describe("the + tag control reads its token the same way the title does", () => {
    function addViaButton(token: string) {
      render(
        <TaskEditModalV2
          task={makeTask({ title: "" })}
          open
          onClose={vi.fn()}
          projects={SAMPLE_PROJECTS}
        />
      );
      fireEvent.click(screen.getByText("+ tag"));
      const input = screen.getByLabelText("New tag");
      fireEvent.change(input, { target: { value: token } });
      setFieldSpy.mockClear();
      fireEvent.keyDown(input, { key: "Enter" });
    }

    it("files the task when the tag names a project", () => {
      // The reported bug: `#personal` typed in the title filed the task, while
      // the same word typed into the tag field two inches away made a tag of it.
      addViaButton("personal");
      expect(setFieldSpy).toHaveBeenCalledWith("project_id", "proj-2");
      expect(setFieldSpy).not.toHaveBeenCalledWith("tags", ["personal"]);
    });

    it("sets the priority from its code", () => {
      addViaButton("p1");
      expect(setFieldSpy).toHaveBeenCalledWith("priority", "p1");
    });

    it("sets the estimate from its size code", () => {
      addViaButton("xs");
      expect(setFieldSpy).toHaveBeenCalledWith("duration_minutes", 30);
    });

    it("still tags a word that names nothing", () => {
      addViaButton("work");
      expect(setFieldSpy).toHaveBeenCalledWith("tags", ["work"]);
    });
  });

  it("absorbs a trailing token when Esc closes the modal", async () => {
    // Esc unmounts the input, and React fires no `onBlur` on unmount — so the
    // close path has to absorb too, or the token is saved into the title.
    const onClose = vi.fn();
    render(<TaskEditModalV2 task={makeTask({ title: "" })} open onClose={onClose} />);
    const input = screen.getByPlaceholderText("Task title or /command…");
    fireEvent.change(input, { target: { value: "buy toothpaste #xs" } });
    setFieldSpy.mockClear();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(setFieldSpy).toHaveBeenCalledWith("duration_minutes", 30);
    expect(setFieldSpy).toHaveBeenCalledWith("title", "buy toothpaste");
  });
});

describe("Title blur does not dirty an untouched task", () => {
  it("writes nothing when the title is blurred unchanged", () => {
    // The blur/Enter/close flush runs on every focus loss. Writing
    // unconditionally marked a task the user never edited as dirty, which
    // flipped the header's save indicator, fired a pointless PATCH, and made
    // `hasChanges` true so an abandoned draft stopped being cleaned up.
    render(
      <TaskEditModalV2
        task={makeTask({ title: "Archive the Q3 board" })}
        open
        onClose={vi.fn()}
      />
    );
    const input = screen.getByPlaceholderText("Task title or /command…");
    setFieldSpy.mockClear();
    fireEvent.blur(input, { target: { value: "Archive the Q3 board" } });
    expect(setFieldSpy).not.toHaveBeenCalled();
  });

  it("still writes when the title actually changed", () => {
    render(
      <TaskEditModalV2 task={makeTask({ title: "old" })} open onClose={vi.fn()} />
    );
    const input = screen.getByPlaceholderText("Task title or /command…");
    fireEvent.change(input, { target: { value: "new" } });
    expect(setFieldSpy).toHaveBeenCalledWith("title", "new");
  });

  it("does not dirty the task when Esc closes it untouched", () => {
    render(
      <TaskEditModalV2 task={makeTask({ title: "untouched" })} open onClose={vi.fn()} />
    );
    setFieldSpy.mockClear();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(setFieldSpy).not.toHaveBeenCalled();
  });
});

describe("Failed saves", () => {
  const failed = (message: string) => {
    saveState.current = {
      status: "error",
      lastError: new Error(message),
      fieldErrors: {},
      hasUnsavedWork: true,
    };
  };

  it("states the reason in the modal itself, not only in a tooltip", () => {
    failed("Notes is too long — 50,000 characters max.");
    render(<TaskEditModalV2 task={makeTask()} open onClose={vi.fn()} />);

    expect(screen.getByRole("alert")).toHaveTextContent("Notes is too long");
  });

  it("offers a retry that doesn't depend on typing again", () => {
    failed("Save failed");
    render(<TaskEditModalV2 task={makeTask()} open onClose={vi.fn()} />);

    fireEvent.click(within(screen.getByRole("alert")).getByText("Retry"));
    expect(retrySpy).toHaveBeenCalled();
  });

  it("says nothing when there's nothing wrong", () => {
    render(<TaskEditModalV2 task={makeTask()} open onClose={vi.fn()} />);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("marks the field the failure is about", () => {
    saveState.current = {
      status: "error",
      lastError: new Error("Notes is too long — 50,000 characters max."),
      fieldErrors: { description: "Notes is too long — 50,000 characters max." },
      hasUnsavedWork: true,
    };
    render(
      <TaskEditModalV2
        task={makeTask({ description: "some notes" })}
        open
        onClose={vi.fn()}
      />
    );
    // Once in the banner, once against the Notes field itself.
    expect(screen.getAllByText(/Notes is too long/)).toHaveLength(2);
  });

  it("won't let the editor close over an edit the server never took", () => {
    const onClose = vi.fn();
    failed("Save failed");
    render(<TaskEditModalV2 task={makeTask()} open onClose={onClose} />);

    fireEvent.keyDown(window, { key: "Escape" });

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("closes anyway when the user says so", () => {
    const onClose = vi.fn();
    failed("Save failed");
    render(<TaskEditModalV2 task={makeTask()} open onClose={onClose} />);

    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getByText("Close anyway"));

    expect(onClose).toHaveBeenCalled();
  });

  it("retries from the prompt instead of losing the edit", () => {
    failed("Save failed");
    render(<TaskEditModalV2 task={makeTask()} open onClose={vi.fn()} />);

    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getByText("Retry save"));
    expect(retrySpy).toHaveBeenCalled();
  });

  it("keeps Esc from escaping the very guard it triggered", () => {
    const onClose = vi.fn();
    failed("Save failed");
    render(<TaskEditModalV2 task={makeTask()} open onClose={onClose} />);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    // A second Esc backs out of the prompt rather than dismissing the editor.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("closes without ceremony when the save is merely queued", () => {
    // `flushOnExit` persists a pending save, so prompting here would fire on
    // every close inside the 250ms debounce window.
    const onClose = vi.fn();
    saveState.current = {
      status: "pending",
      lastError: null,
      fieldErrors: {},
      hasUnsavedWork: true,
    };
    render(<TaskEditModalV2 task={makeTask()} open onClose={onClose} />);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});
