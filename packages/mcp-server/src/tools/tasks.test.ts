import { describe, expect, it, vi, beforeEach } from "vitest";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SupabaseClient } from "@do-done/api-client";
import { ProjectsApi, TasksApi } from "@do-done/api-client";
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
