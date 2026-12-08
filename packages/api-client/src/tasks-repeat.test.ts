import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Task } from "@do-done/shared";
import { TasksApi } from "./tasks.js";

const USER = "00000000-0000-0000-0000-000000000099";

type Row = Record<string, unknown>;

/**
 * An in-memory stand-in for the parts of supabase-js the repeat path uses:
 * select / insert / update / upsert with eq, is, not-in and in filters, plus
 * the `place_task` RPC. Enough to run the real `TasksApi` code end to end.
 */
function makeDb(seed: { tasks?: Row[]; prefs?: Row; links?: Row[] } = {}) {
  const tables: Record<string, Row[]> = {
    tasks: (seed.tasks ?? []).map((t) => ({ deleted_at: null, ...t })),
    user_preferences: seed.prefs ? [seed.prefs] : [],
    task_locations: seed.links ?? [],
  };
  let nextId = 1000;
  const hooks: { afterInsert?: (row: Row) => void } = {};

  function from(table: string) {
    const rows = tables[table] ?? (tables[table] = []);
    const filters: Array<(r: Row) => boolean> = [];
    let op: "select" | "insert" | "update" | "upsert" = "select";
    let payload: Row | Row[] | null = null;
    let limitN: number | null = null;

    const run = (): { data: Row[]; error: null } => {
      if (op === "insert" || op === "upsert") {
        const list = Array.isArray(payload) ? payload : [payload!];
        const made = list.map((r) => {
          const row: Row =
            table === "tasks"
              ? {
                  id: `00000000-0000-0000-0000-${String(nextId++).padStart(12, "0")}`,
                  deleted_at: null,
                  completed_at: null,
                  sort_order: 0,
                  depth: 0,
                  focus_override: null,
                  calendar_event_id: null,
                  created_at: new Date().toISOString(),
                  updated_at: new Date().toISOString(),
                  ...r,
                }
              : { ...r };
          rows.push(row);
          hooks.afterInsert?.(row);
          return row;
        });
        return { data: made, error: null };
      }
      const hit = rows.filter((r) => filters.every((f) => f(r)));
      if (op === "update") {
        for (const r of hit) Object.assign(r, payload);
      }
      return { data: limitN === null ? hit : hit.slice(0, limitN), error: null };
    };

    const builder: Record<string, unknown> = {
      select: () => builder,
      insert: (r: Row | Row[]) => ((op = "insert"), (payload = r), builder),
      upsert: (r: Row | Row[]) => ((op = "upsert"), (payload = r), builder),
      update: (r: Row) => ((op = "update"), (payload = r), builder),
      eq: (col: string, v: unknown) => (filters.push((r) => r[col] === v), builder),
      is: (col: string, v: unknown) =>
        (filters.push((r) => (r[col] ?? null) === v), builder),
      in: (col: string, vs: unknown[]) =>
        (filters.push((r) => vs.includes(r[col])), builder),
      not: (col: string, operator: string, v: string) => {
        if (operator === "in") {
          const vs = v.replace(/[()]/g, "").split(",");
          filters.push((r) => !vs.includes(String(r[col])));
        } else if (operator === "is") {
          filters.push((r) => (r[col] ?? null) !== null);
        }
        return builder;
      },
      order: () => builder,
      limit: (n: number) => ((limitN = n), builder),
      single: async () => {
        const { data } = run();
        return data[0]
          ? { data: { ...data[0] }, error: null }
          : { data: null, error: { code: "PGRST116", message: "no rows" } };
      },
      maybeSingle: async () => {
        const { data } = run();
        return { data: data[0] ? { ...data[0] } : null, error: null };
      },
      then: (resolve: (v: unknown) => unknown) => resolve(run()),
    };
    return builder;
  }

  const supabase = {
    from,
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name !== "place_task") return { data: null, error: new Error(name) };
      const after = tables.tasks!.find((t) => t.id === args.p_after);
      const task = tables.tasks!.find((t) => t.id === args.p_task);
      const key = ((after?.sort_order as number) ?? 0) + 0.5;
      if (task) task.sort_order = key;
      return { data: key, error: null };
    },
  };
  return { supabase, tables, hooks };
}

function task(overrides: Partial<Task> = {}): Row {
  return {
    id: "00000000-0000-0000-0000-000000000001",
    user_id: USER,
    title: "Water the plants",
    description: "the ones by the window",
    status: "next",
    priority: "p2",
    project_id: null,
    scheduled_date: "2026-12-07",
    scheduled_time: "09:00",
    deadline_date: null,
    deadline_time: null,
    duration_minutes: 15,
    recurrence_rule: "FREQ=WEEKLY",
    tags: ["home"],
    parent_task_id: null,
    depth: 0,
    sort_order: 5,
    focus_override: null,
    calendar_event_id: null,
    created_at: "2026-11-01T00:00:00.000Z",
    updated_at: "2026-11-01T00:00:00.000Z",
    completed_at: null,
    ...overrides,
  };
}

function apiFor(db: ReturnType<typeof makeDb>) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return new TasksApi(db.supabase as any, USER);
}

const live = (db: ReturnType<typeof makeDb>) =>
  db.tables.tasks!.filter((t) => t.deleted_at === null);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // Monday 7 December 2026, 20:00 UTC.
  vi.setSystemTime(new Date("2026-12-07T20:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("completing a repeating task", () => {
  it("leaves the task done and creates the next occurrence", async () => {
    const db = makeDb({ tasks: [task()], prefs: { user_id: USER, timezone: "UTC" } });
    const res = await apiFor(db).complete("00000000-0000-0000-0000-000000000001");

    expect(res.error).toBeNull();
    expect(res.data?.status).toBe("done");
    expect(res.data?.recurrence_rule).toBe("FREQ=WEEKLY");
    expect(res.next).toMatchObject({
      title: "Water the plants",
      description: "the ones by the window",
      status: "next",
      priority: "p2",
      scheduled_date: "2026-12-14",
      scheduled_time: "09:00",
      duration_minutes: 15,
      recurrence_rule: "FREQ=WEEKLY",
      tags: ["home"],
      repeated_from: "00000000-0000-0000-0000-000000000001",
      completed_at: null,
    });
    // Placed directly after the task it replaces, not first in the order.
    expect(res.next?.sort_order).toBe(5.5);
    expect(live(db)).toHaveLength(2);
  });

  it("starts the new occurrence fresh when the task was in progress", async () => {
    const db = makeDb({ tasks: [task({ status: "in_progress" })] });
    const res = await apiFor(db).complete("00000000-0000-0000-0000-000000000001");
    expect(res.next?.status).toBe("not_started");
  });

  it("skips past dates using the user's timezone, not the process clock", async () => {
    // 20:00 UTC on Monday is already Tuesday the 8th in Auckland, so a daily
    // task a week late comes back on the 9th. The process clock would say 8th.
    const db = makeDb({
      tasks: [task({ recurrence_rule: "FREQ=DAILY", scheduled_date: "2026-11-30" })],
      prefs: { user_id: USER, timezone: "Pacific/Auckland" },
    });
    const res = await apiFor(db).complete("00000000-0000-0000-0000-000000000001");
    expect(res.next?.scheduled_date).toBe("2026-12-09");
  });

  it("does nothing extra for a task that does not repeat", async () => {
    const db = makeDb({ tasks: [task({ recurrence_rule: null })] });
    const res = await apiFor(db).complete("00000000-0000-0000-0000-000000000001");
    expect(res.next).toBeUndefined();
    expect(live(db)).toHaveLength(1);
  });

  it("creates nothing for a rule it cannot read, or one past its end", async () => {
    for (const rule of ["FREQ=HOURLY", "FREQ=WEEKLY;UNTIL=20261210"]) {
      const db = makeDb({ tasks: [task({ recurrence_rule: rule })] });
      const res = await apiFor(db).complete("00000000-0000-0000-0000-000000000001");
      expect(res.next).toBeNull();
      expect(live(db)).toHaveLength(1);
    }
  });

  it("never repeats a shopping-list item", async () => {
    const db = makeDb({ tasks: [task({ is_list_item: true })] });
    const res = await apiFor(db).complete("00000000-0000-0000-0000-000000000001");
    expect(res.next).toBeUndefined();
    expect(live(db)).toHaveLength(1);
  });

  it("copies subtasks unticked and shifted, and copies place reminders", async () => {
    const parent = "00000000-0000-0000-0000-000000000001";
    const db = makeDb({
      tasks: [
        task(),
        task({
          id: "00000000-0000-0000-0000-000000000002",
          title: "Fill the can",
          parent_task_id: parent,
          depth: 1,
          status: "done",
          recurrence_rule: null,
          scheduled_date: "2026-12-07",
        }),
        task({
          id: "00000000-0000-0000-0000-000000000003",
          title: "Check the soil",
          parent_task_id: "00000000-0000-0000-0000-000000000002",
          depth: 2,
          status: "not_started",
          recurrence_rule: null,
          scheduled_date: null,
        }),
      ],
      links: [{ task_id: parent, location_id: "loc-1", trigger_type: "enter" }],
    });
    const res = await apiFor(db).complete(parent);
    const newId = res.next!.id;

    const child = live(db).find((t) => t.parent_task_id === newId);
    expect(child).toMatchObject({
      title: "Fill the can",
      status: "not_started",
      scheduled_date: "2026-12-14",
    });
    const grandchild = live(db).find((t) => t.parent_task_id === child!.id);
    expect(grandchild).toMatchObject({ title: "Check the soil", status: "not_started" });
    expect(db.tables.task_locations).toContainEqual({
      task_id: newId,
      location_id: "loc-1",
      trigger_type: "enter",
    });
  });
});

describe("undoing the completion of a repeating task", () => {
  it("reopen() removes the occurrence it created", async () => {
    const db = makeDb({ tasks: [task()] });
    const api = apiFor(db);
    const done = await api.complete("00000000-0000-0000-0000-000000000001");
    await api.reopen("00000000-0000-0000-0000-000000000001", "next");

    const rows = live(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "next", scheduled_date: "2026-12-07" });
    expect(db.tables.tasks!.find((t) => t.id === done.next!.id)?.deleted_at).not.toBeNull();
  });

  it("update() out of done removes it too", async () => {
    const db = makeDb({ tasks: [task()] });
    const api = apiFor(db);
    await api.complete("00000000-0000-0000-0000-000000000001");
    await api.update("00000000-0000-0000-0000-000000000001", { status: "not_started" });
    expect(live(db)).toHaveLength(1);
  });

  it("takes the occurrence's subtasks with it", async () => {
    const parent = "00000000-0000-0000-0000-000000000001";
    const db = makeDb({
      tasks: [
        task(),
        task({
          id: "00000000-0000-0000-0000-000000000002",
          parent_task_id: parent,
          depth: 1,
          recurrence_rule: null,
        }),
      ],
    });
    const api = apiFor(db);
    await api.complete(parent);
    await api.reopen(parent);
    expect(live(db).map((t) => t.id).sort()).toEqual([
      parent,
      "00000000-0000-0000-0000-000000000002",
    ]);
  });

  it("leaves an occurrence that has itself been completed", async () => {
    const db = makeDb({ tasks: [task()] });
    const api = apiFor(db);
    const first = await api.complete("00000000-0000-0000-0000-000000000001");
    const second = await api.complete(first.next!.id);
    await api.reopen("00000000-0000-0000-0000-000000000001");

    const ids = live(db).map((t) => t.id);
    expect(ids).toContain(first.next!.id);
    expect(ids).toContain(second.next!.id);
  });

  it("completing again reuses an occurrence a failed undo left behind", async () => {
    const db = makeDb({ tasks: [task()] });
    const api = apiFor(db);
    const first = await api.complete("00000000-0000-0000-0000-000000000001");
    // A reopen that did not get to withdraw: only the status went back.
    db.tables.tasks![0]!.status = "next";
    db.tables.tasks![0]!.completed_at = null;
    const again = await api.complete("00000000-0000-0000-0000-000000000001");

    expect(again.next?.id).toBe(first.next!.id);
    expect(live(db)).toHaveLength(2);
  });

  it("takes the new row back when a reopen lands before the insert", async () => {
    const db = makeDb({ tasks: [task()] });
    // Simulate the undo arriving while the insert is in flight: it reopens the
    // task, but found no occurrence to withdraw because there was none yet.
    db.hooks.afterInsert = (row) => {
      if (row.repeated_from) db.tables.tasks![0]!.status = "next";
    };
    const res = await apiFor(db).complete("00000000-0000-0000-0000-000000000001");

    expect(res.next).toBeNull();
    expect(live(db)).toHaveLength(1);
  });
});
