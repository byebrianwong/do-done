import { beforeEach, describe, expect, it } from "vitest";
import { ProjectsApi } from "./projects.js";
import { TasksApi } from "./tasks.js";

/**
 * The stdio MCP server holds a service-role client, which bypasses RLS. These
 * tests run the API against a database with two accounts in it and no RLS, so the
 * only thing that can keep them apart is the API's own filters.
 */

const ME = "user-me";
const OTHER = "user-other";

type Row = Record<string, unknown>;

/** What `rpc` answers. The default is a database without the function. */
type RpcAnswer = { data: unknown; error: unknown };
const NO_FUNCTION: RpcAnswer = {
  data: null,
  error: { code: "PGRST202", message: "Could not find the function" },
};

function makeDb(tables: Record<string, Row[]>) {
  const searches: unknown[][] = [];
  const rpcs: unknown[][] = [];
  const rpcAnswer = { current: NO_FUNCTION };
  const rpc = async (...args: unknown[]) => {
    rpcs.push(args);
    return rpcAnswer.current;
  };
  function from(table: string) {
    const rows = (tables[table] ??= []);
    const filters: Array<(r: Row) => boolean> = [];
    let op: "select" | "insert" | "update" | "delete" = "select";
    let payload: Row = {};
    const run = () => {
      if (op === "insert") {
        const row = { id: `new-${rows.length}`, deleted_at: null, ...payload };
        rows.push(row);
        return [row];
      }
      const hit = rows.filter((r) => filters.every((f) => f(r)));
      if (op === "update") for (const r of hit) Object.assign(r, payload);
      if (op === "delete") tables[table] = rows.filter((r) => !hit.includes(r));
      return hit.map((r) => ({ ...r }));
    };
    const one = async (missingIsError: boolean) => {
      const [row] = run();
      if (row) return { data: row, error: null };
      return {
        data: null,
        error: missingIsError ? { code: "PGRST116", message: "no rows" } : null,
      };
    };
    const handlers: Record<string, (...args: never[]) => unknown> = {
      insert: (r: Row) => ((op = "insert"), (payload = r), builder),
      update: (r: Row) => ((op = "update"), (payload = r), builder),
      delete: () => ((op = "delete"), builder),
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), builder),
      is: (c: string, v: unknown) =>
        (filters.push((r) => (r[c] ?? null) === v), builder),
      in: (c: string, vs: unknown[]) =>
        (filters.push((r) => vs.includes(r[c])), builder),
      textSearch: (...args: unknown[]) => (searches.push(args), builder),
      single: () => one(true),
      maybeSingle: () => one(false),
      then: (resolve: (v: unknown) => unknown) =>
        resolve({ data: run(), error: null }),
    };
    // Anything else (select, order, limit, not, or, …) just chains, so a read
    // that relied on one of those to separate the accounts would fail here.
    const builder: unknown = new Proxy(
      {},
      { get: (_t, prop: string) => handlers[prop] ?? (() => builder) }
    );
    return builder;
  }
  return { client: { from, rpc }, tables, searches, rpcs, rpcAnswer };
}

const task = (id: string, user_id: string, extra: Row = {}): Row => ({
  id,
  user_id,
  title: `Pay the bill (${id})`,
  description: null,
  status: "not_started",
  project_id: null,
  parent_task_id: null,
  scheduled_date: null,
  deadline_date: null,
  recurrence_rule: null,
  completed_at: null,
  deleted_at: null,
  is_list_item: false,
  tags: ["bills"],
  sort_order: 0,
  ...extra,
});

let db: ReturnType<typeof makeDb>;
let tasks: TasksApi;
let projects: ProjectsApi;

beforeEach(() => {
  db = makeDb({
    tasks: [
      task("mine", ME, { project_id: "my-project" }),
      task("theirs", OTHER, { project_id: "their-project" }),
      task("their-item", OTHER, { project_id: "my-project", is_list_item: true }),
    ],
    projects: [
      { id: "my-project", user_id: ME, name: "Home" },
      { id: "their-project", user_id: OTHER, name: "Secret" },
    ],
    user_preferences: [],
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tasks = new TasksApi(db.client as any, ME);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  projects = new ProjectsApi(db.client as any, ME);
});

const theirs = () => db.tables.tasks!.find((t) => t.id === "theirs")!;

describe("TasksApi reads only its own user's tasks", () => {
  const reads: Array<[string, () => Promise<{ data: unknown }>]> = [
    ["search", () => tasks.search("bill")],
    ["list", () => tasks.list({ search_query: "bill", limit: 50, offset: 0 })],
    ["listOpen", () => tasks.listOpen({ datedThrough: "2026-12-31" })],
    ["listByTag", () => tasks.listByTag("bills")],
    ["listCompleted", () => tasks.listCompleted()],
    ["listSubtasks", () => tasks.listSubtasks("theirs")],
    ["listItems", () => tasks.listItems("my-project")],
    ["listUndated", () => tasks.listUndated()],
    ["listOverdue", () => tasks.listOverdue()],
    ["getToday", () => tasks.getToday()],
    ["getUpcoming", () => tasks.getUpcoming()],
    ["getDatedBetween", () => tasks.getDatedBetween("2026-01-01", "2026-12-31")],
    ["getOverdue", () => tasks.getOverdue("2026-12-31")],
  ];
  it.each(reads)("%s", async (_name, read) => {
    const rows = (await read()).data as Row[];
    expect(rows.filter((r) => r.user_id !== ME)).toEqual([]);
  });

  it("getById finds its own task and not another account's", async () => {
    expect((await tasks.getById("mine")).data?.id).toBe("mine");
    const { data, error } = await tasks.getById("theirs");
    expect(data).toBeNull();
    expect(error).not.toBeNull();
  });
});

describe("TasksApi writes only its own user's tasks", () => {
  const writes: Array<[string, () => Promise<{ error: Error | null }>]> = [
    ["update", () => tasks.update("theirs", { title: "Changed" })],
    ["complete", () => tasks.complete("theirs")],
    ["reopen", () => tasks.reopen("theirs")],
  ];
  it.each(writes)("%s changes nothing and reports an error", async (_n, write) => {
    const before = { ...theirs() };
    const { error } = await write();
    expect(error).not.toBeNull();
    expect(theirs()).toEqual(before);
  });

  it("delete changes nothing", async () => {
    await tasks.delete("theirs");
    expect(theirs().deleted_at).toBeNull();
  });

  it("still updates its own task", async () => {
    const { data, error } = await tasks.update("mine", { title: "Changed" });
    expect(error).toBeNull();
    expect(data?.title).toBe("Changed");
  });

  it("does not copy a project from another account's parent task", async () => {
    const { data } = await tasks.create({ title: "Sub", parent_task_id: "theirs" });
    expect(data?.project_id).toBeUndefined();
  });
});

describe("ProjectsApi stays inside its own user's projects", () => {
  it("getById", async () => {
    expect((await projects.getById("my-project")).data?.name).toBe("Home");
    expect((await projects.getById("their-project")).data).toBeNull();
  });

  it("delete", async () => {
    await projects.delete("their-project");
    expect(db.tables.projects).toHaveLength(2);
  });

  it("listWithCounts counts only its own tasks", async () => {
    const { data } = await projects.listWithCounts();
    expect(data.map((p) => [p.id, p.task_count])).toEqual([["my-project", 1]]);
  });
});

describe("search text", () => {
  it("is read as typed words, not as a raw tsquery", async () => {
    // A raw tsquery rejects a plain space, so "electricity bill" was an error.
    await tasks.search("electricity bill");
    await tasks.list({ search_query: "electricity bill", limit: 50, offset: 0 });
    expect(db.searches).toEqual([
      ["fts", "electricity bill", { type: "websearch" }],
      ["fts", "electricity bill", { type: "websearch" }],
    ]);
  });
});

describe("search uses the search_tasks function when there is one", () => {
  const call = [
    "search_tasks",
    { p_user: ME, p_query: "natura", p_limit: 20 },
  ];

  it("passes its own user id, because the function has no other filter", async () => {
    await tasks.search("natura");
    expect(db.rpcs).toEqual([call]);
  });

  it("keeps the function's order and names the near-misses", async () => {
    db.rpcAnswer.current = {
      data: [
        { task: task("exact", ME), near_miss: false },
        { task: task("close", ME), near_miss: true },
      ],
      error: null,
    };
    const { data, nearMissIds, error } = await tasks.search("natura");
    expect(error).toBeNull();
    expect(data.map((t) => t.id)).toEqual(["exact", "close"]);
    expect(nearMissIds).toEqual(["close"]);
    expect(db.searches).toEqual([]);
  });

  it.each(["PGRST202", "42883"])(
    "falls back to full-text search when it is missing (%s)",
    async (code) => {
      db.rpcAnswer.current = { data: null, error: { code, message: "missing" } };
      const { data, nearMissIds, error } = await tasks.search("bill");
      expect(error).toBeNull();
      expect(data.map((t) => t.id)).toEqual(["mine"]);
      expect(nearMissIds).toEqual([]);
      expect(db.searches).toHaveLength(1);
    }
  );

  it("reports any other failure instead of hiding it behind the fallback", async () => {
    const failure = { code: "57014", message: "statement timeout" };
    db.rpcAnswer.current = { data: null, error: failure };
    const { data, error } = await tasks.search("bill");
    expect(data).toEqual([]);
    expect(error).toEqual(failure);
    expect(db.searches).toEqual([]);
  });

  it("does not call it without a user id to pass", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await new TasksApi(db.client as any).search("bill");
    expect(db.rpcs).toEqual([]);
    expect(db.searches).toHaveLength(1);
  });
});
