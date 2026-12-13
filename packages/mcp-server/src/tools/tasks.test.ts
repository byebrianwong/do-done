import { describe, expect, it, vi, beforeEach } from "vitest";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SupabaseClient } from "@do-done/api-client";
import type { Task } from "@do-done/shared";
import { ProjectsApi, TasksApi, UserPrefsApi } from "@do-done/api-client";
import { registerTools } from "./index.js";

type Handler = (args: Record<string, unknown>) => Promise<{
  content: Array<{ text: string }>;
}>;

const NO_ROWS = Object.assign(new Error("no rows"), { code: "PGRST116" });
const missing = { data: null, error: NO_ROWS };

function tools(): Map<string, Handler> {
  const found = new Map<string, Handler>();
  const server = {
    tool: (name: string, _d: string, _s: unknown, handler: Handler) =>
      found.set(name, handler),
  };
  registerTools(
    server as unknown as McpServer,
    {} as SupabaseClient,
    "user-1"
  );
  return found;
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("project_id and parent_task_id must be the user's own", () => {
  it("create_task refuses a project it cannot find", async () => {
    vi.spyOn(ProjectsApi.prototype, "getById").mockResolvedValue(missing);
    const create = vi.spyOn(TasksApi.prototype, "create");
    const res = await tools().get("create_task")!({ title: "x", project_id: "p" });
    expect(res.content[0]!.text).toBe("Error: no project with that id.");
    expect(create).not.toHaveBeenCalled();
  });

  it("create_task refuses a parent it cannot find", async () => {
    vi.spyOn(TasksApi.prototype, "getById").mockResolvedValue(missing);
    const create = vi.spyOn(TasksApi.prototype, "create");
    const res = await tools().get("create_task")!({ title: "x", parent_task_id: "t" });
    expect(res.content[0]!.text).toBe("Error: no parent task with that id.");
    expect(create).not.toHaveBeenCalled();
  });

  it("update_task refuses a project it cannot find", async () => {
    vi.spyOn(ProjectsApi.prototype, "getById").mockResolvedValue(missing);
    const update = vi.spyOn(TasksApi.prototype, "update");
    const res = await tools().get("update_task")!({ id: "t", project_id: "p" });
    expect(res.content[0]!.text).toBe("Error: no project with that id.");
    expect(update).not.toHaveBeenCalled();
  });

  it("reports a failed lookup as a failure, not as a missing project", async () => {
    vi.spyOn(ProjectsApi.prototype, "getById").mockResolvedValue({
      data: null,
      error: new Error("timeout"),
    });
    const res = await tools().get("create_task")!({ title: "x", project_id: "p" });
    expect(res.content[0]!.text).toBe("Error: timeout");
  });
});

describe("a task that is not there", () => {
  it.each(["update_task", "complete_task"])("%s says so", async (name) => {
    vi.spyOn(TasksApi.prototype, "update").mockResolvedValue(missing);
    const res = await tools().get(name)!({ id: "t" });
    expect(res.content[0]!.text).toBe("Error: no task with that id.");
  });
});

describe("search_tasks keeps near-misses apart from matches", () => {
  const row = (id: string, title: string) =>
    ({ id, title, status: "not_started", priority: "p4", tags: [] }) as unknown as Task;
  const exact = row("a", "Pay Natera bill");
  const close = row("b", "Call Natura");

  async function search(data: Task[], nearMissIds: string[]) {
    vi.spyOn(UserPrefsApi.prototype, "get").mockResolvedValue({
      data: null,
      error: null,
    } as never);
    vi.spyOn(TasksApi.prototype, "search").mockResolvedValue({
      data,
      nearMissIds,
      error: null,
    });
    const res = await tools().get("search_tasks")!({ query: "natera" });
    return res.content[0]!.text;
  }

  it("lists them separately and leaves them out of the count", async () => {
    const out = JSON.parse(await search([exact, close], ["b"]));
    expect(out.count).toBe(1);
    expect(out.tasks.map((t: Task) => t.id)).toEqual(["a"]);
    expect(out.near_misses.map((t: Task) => t.id)).toEqual(["b"]);
  });

  it("reports no matches when every result is a near-miss", async () => {
    const out = JSON.parse(await search([close], ["b"]));
    expect(out).toMatchObject({ count: 0, tasks: [] });
    expect(out.near_misses).toHaveLength(1);
  });

  it("leaves near_misses out when there are none", async () => {
    expect(JSON.parse(await search([exact], []))).not.toHaveProperty("near_misses");
    expect(await search([], [])).toBe("No tasks found matching your query.");
  });
});
