import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const search = vi.fn();

vi.mock("@/lib/supabase/tasks-client", () => ({
  getClientTasksApi: vi.fn(async () => ({ search })),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/today",
}));

import { CommandPalette } from "./command-palette";

function searchFor(text: string) {
  render(<CommandPalette projects={[]} />);
  fireEvent.keyDown(window, { key: "k", metaKey: true });
  fireEvent.change(screen.getByPlaceholderText(/search tasks/i), {
    target: { value: text },
  });
}

beforeEach(() => {
  search.mockReset();
});

describe("CommandPalette task search", () => {
  it("says the search failed, not that nothing matched", async () => {
    search.mockResolvedValue({ data: [], error: new Error("offline") });
    searchFor("zzz");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /couldn't search your tasks/i
    );
    expect(screen.queryByText("No matches.")).toBeNull();
  });

  it("says so when the call throws, and stops searching", async () => {
    search.mockRejectedValue(new Error("network"));
    searchFor("zzz");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("Searching...")).toBeNull();
  });

  it("says nothing matched when the search worked", async () => {
    search.mockResolvedValue({ data: [], error: null });
    searchFor("zzz");
    expect(await screen.findByText("No matches.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("drops the failure once the field is cleared", async () => {
    search.mockResolvedValue({ data: [], error: new Error("offline") });
    searchFor("zzz");
    await screen.findByRole("alert");
    fireEvent.change(screen.getByPlaceholderText(/search tasks/i), {
      target: { value: "" },
    });
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});
