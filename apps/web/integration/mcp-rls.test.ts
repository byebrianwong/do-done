import { execFileSync } from "node:child_process";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ProjectsApi, TasksApi } from "@do-done/api-client";
import { createDoDoneServer } from "@do-done/mcp-server";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import { POST } from "@/app/api/mcp/route";
import { generateToken, hashToken } from "@/lib/oauth/crypto";
import { createUserScopedSupabase } from "@/lib/supabase/user-scoped";

/**
 * One account must never reach another's rows through the hosted MCP endpoint,
 * even when the API classes forget their `user_id` filter.
 *
 * Everything here is real: the route handler, the OAuth token lookup, the
 * signed token, PostgREST and the policies.
 */

const url = inject("supabaseUrl");
const admin = createClient(url, inject("serviceKey"), {
  auth: { persistSession: false, autoRefreshToken: false },
});

interface Account {
  id: string;
  token: string;
  project: string;
  list: string;
  task: string;
}
let alice: Account;
let bob: Account;

async function ok<T>(p: PromiseLike<{ data: T; error: unknown }>): Promise<NonNullable<T>> {
  const { data, error } = await p;
  if (error) throw new Error(JSON.stringify(error));
  return data!;
}

const CLIENT_ID = "ddc_test";

/** A user with a project, a shopping list, one task and an OAuth token. */
async function newAccount(name: string): Promise<Account> {
  const { data, error } = await admin.auth.admin.createUser({
    email: `${name}-${randomUUID()}@example.test`,
    password: randomUUID(),
    email_confirm: true,
  });
  if (error) throw error;
  const user_id = data.user.id;
  const token = generateToken();
  await ok(
    admin
      .from("oauth_tokens")
      .insert({
        access_token_hash: hashToken(token),
        client_id: CLIENT_ID,
        user_id,
        access_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      })
      .select()
  );
  const row = (table: string, values: object) =>
    ok(admin.from(table).insert({ user_id, ...values }).select("id").single()) as Promise<{
      id: string;
    }>;
  const project = await row("projects", { name: `${name} project` });
  const list = await row("projects", { name: `${name} list`, kind: "list" });
  const task = await row("tasks", {
    title: `${name} secret task`,
    tags: [`${name}-tag`],
    project_id: project.id,
    scheduled_date: "2020-01-01",
    status: "inbox",
  });
  return { id: user_id, token, project: project.id, list: list.id, task: task.id };
}

const rowOf = (id: string) =>
  ok(admin.from("tasks").select("*").eq("id", id).single()) as Promise<Record<string, unknown>>;

/** Call the route the way Claude does: over HTTP, with an OAuth token. */
async function hosted(account: Account): Promise<Client> {
  const client = new Client({ name: "test", version: "0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://localhost/api/mcp"), {
      requestInit: { headers: { Authorization: `Bearer ${account.token}` } },
      fetch: async (input, init) => {
        // The SDK opens an optional GET stream. The route has nothing to push.
        if (init?.method === "GET") return new Response(null, { status: 405 });
        return POST(new Request(input, init));
      },
    })
  );
  return client;
}

/** The tools, with a client and a `user_id` filter that need not agree. */
async function direct(supabase: SupabaseClient, userId: string): Promise<Client> {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createDoDoneServer({ supabase, userId }).connect(b);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(a);
  return client;
}

async function call(client: Client, name: string, args: object = {}): Promise<string> {
  const result = await client.callTool({ name, arguments: { ...args } });
  const text = (result.content as { text: string }[]).map((c) => c.text).join("\n");
  if (result.isError) throw new Error(`${name}: ${text}`);
  return text;
}

async function readAll(client: Client): Promise<string> {
  const { resources } = await client.listResources();
  const read = await Promise.all(resources.map((r) => client.readResource({ uri: r.uri })));
  return JSON.stringify(read);
}

const READ_TOOLS: [string, object][] = [
  ["list_tasks", {}],
  ["search_tasks", { query: "secret" }],
  ["get_agenda", {}],
  ["get_focus_tasks", {}],
  ["get_weekly_summary", {}],
  ["list_projects", {}],
  ["list_tags", {}],
  ["get_garden", {}],
];

beforeAll(async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = url;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = inject("publishableKey");
  process.env.SUPABASE_SERVICE_ROLE_KEY = inject("serviceKey");
  await ok(
    admin
      .from("oauth_clients")
      .insert({ client_id: CLIENT_ID, redirect_uris: ["http://localhost/cb"] })
      .select()
  );
});

beforeEach(async () => {
  process.env.SUPABASE_JWT_SIGNING_KEY = inject("signingKey");
  [alice, bob] = await Promise.all([newAccount("alice"), newAccount("bob")]);
});

describe("with no user_id filter in the API classes", () => {
  // Without a user id, `TasksApi` and `ProjectsApi` add no filter at all.
  const unfiltered = (client: SupabaseClient) => ({
    tasks: new TasksApi(client),
    projects: new ProjectsApi(client),
  });

  it("would leak through the service-role client, so these tests can fail", async () => {
    const { tasks } = unfiltered(admin);
    expect((await tasks.getById(bob.task)).data?.id).toBe(bob.task);
  });

  it("reads only the caller's rows", async () => {
    const { tasks, projects } = unfiltered(createUserScopedSupabase(alice.id));

    const found = await tasks.search("secret");
    expect(found.error).toBeNull();
    expect(found.data.map((t) => t.id)).toEqual([alice.task]);
    expect((await tasks.getById(bob.task)).data).toBeNull();
    expect((await tasks.list()).data.map((t) => t.id)).toEqual([alice.task]);
    expect((await tasks.listTags()).data.map((t) => t.tag)).toEqual(["alice-tag"]);
    expect((await projects.list()).data.map((p) => p.id).sort()).toEqual(
      [alice.project, alice.list].sort()
    );
    expect((await projects.getById(bob.project)).data).toBeNull();
  });

  it("changes only the caller's rows", async () => {
    const client = createUserScopedSupabase(alice.id);
    const { tasks, projects } = unfiltered(client);
    const before = await rowOf(bob.task);

    expect((await tasks.update(bob.task, { title: "changed" })).error).not.toBeNull();
    expect((await tasks.complete(bob.task)).error).not.toBeNull();
    expect((await tasks.reopen(bob.task)).error).not.toBeNull();
    await tasks.delete(bob.task);
    await projects.reorder([bob.project]);
    await projects.delete(bob.project);
    expect((await tasks.adoptOrder([alice.task, bob.task])).error).not.toBeNull();
    expect(
      (await tasks.place(bob.task, { after: alice.task, before: null })).error
    ).not.toBeNull();
    const planted = await client.from("tasks").insert({ title: "planted", user_id: bob.id });
    expect(planted.error?.code).toBe("42501");
    const given = await client.from("tasks").update({ user_id: bob.id }).eq("id", alice.task);
    expect(given.error?.code).toBe("42501");

    expect(await rowOf(bob.task)).toEqual(before);
    const project = await ok(
      admin.from("projects").select("sort_order").eq("id", bob.project).single()
    );
    expect(project).toEqual({ sort_order: 0 });
  });

  it("returns nothing of another user's from any table", async () => {
    await ok(admin.from("user_preferences").insert({ user_id: bob.id }).select());
    await ok(admin.from("tasks").update({ status: "done", completed_at: new Date().toISOString() }).eq("id", bob.task).select());
    const client = createUserScopedSupabase(alice.id);
    for (const table of ["tasks", "projects", "user_preferences", "garden_days", "list_pantry"]) {
      const { data, error } = await client.from(table).select("user_id");
      expect(error, table).toBeNull();
      expect(data!.filter((r) => r.user_id !== alice.id), table).toEqual([]);
    }
    expect((await admin.from("garden_days").select("day").eq("user_id", bob.id)).data).toHaveLength(1);
  });

  it("gives no tool another user's rows when the filter names the wrong user", async () => {
    const client = await direct(createUserScopedSupabase(alice.id), bob.id);
    for (const [name, args] of READ_TOOLS) {
      const text = await call(client, name, args);
      expect(text, name).not.toContain("bob");
      expect(text, name).not.toContain(bob.task);
    }
    expect(await readAll(client)).not.toContain("bob");
    await call(client, "update_task", { id: bob.task, title: "changed" });
    await call(client, "organize_tasks", { instructions: "complete all p4 tasks" });
    expect(await rowOf(bob.task)).toMatchObject({ title: "bob secret task", status: "inbox" });
  });
});

describe("through the hosted route", () => {
  it("every read tool and resource gives what the service-role client gave", async () => {
    // A finished task, so the garden and the weekly summary have something.
    await ok(admin.from("tasks").insert({ user_id: alice.id, title: "done", status: "done", completed_at: new Date().toISOString() }).select());
    const route = await hosted(alice);
    const service = await direct(admin, alice.id);

    for (const [name, args] of READ_TOOLS) {
      const text = await call(route, name, args);
      expect(text, name).not.toMatch(/^Error/);
      expect(text, name).not.toContain("bob");
      expect(text, name).toBe(await call(service, name, args));
    }
    const resources = await readAll(route);
    expect(resources).toContain("alice secret task");
    expect(resources).toBe(await readAll(service));
  });

  it("every write tool works", async () => {
    const client = await hosted(alice);
    const { tools } = await client.listTools();
    const covered = [
      ...READ_TOOLS.map(([name]) => name),
      "create_task",
      "update_task",
      "complete_task",
      "organize_tasks",
      "reorder_projects",
    ];
    expect(tools.map((t) => t.name).sort()).toEqual(covered.sort());

    const created = await call(client, "create_task", {
      title: "Buy a kettle",
      project_id: alice.project,
      parent_task_id: alice.task,
      scheduled_date: "2030-01-01",
    });
    const id = /\(([0-9a-f-]{36})\)/.exec(created)![1]!;
    expect(await rowOf(id)).toMatchObject({ user_id: alice.id, parent_task_id: alice.task });

    // Moving the parent carries its subtask.
    expect(await call(client, "update_task", { id: alice.task, project_id: null })).toMatch(/^Updated/);
    expect((await rowOf(id)).project_id).toBeNull();

    expect(await call(client, "organize_tasks", { instructions: "set all overdue tasks to p1" })).toContain("Applied: 1");
    expect((await rowOf(alice.task)).priority).toBe("p1");

    expect(await call(client, "reorder_projects", { ordered_ids: [alice.list, alice.project] })).toMatch(/^Reordered 2/);
    const order = await ok(admin.from("projects").select("id").eq("user_id", alice.id).order("sort_order"));
    expect(order.map((p) => p.id)).toEqual([alice.list, alice.project]);

    expect(await call(client, "complete_task", { id })).toMatch(/^Completed/);
    expect((await admin.from("garden_days").select("day").eq("user_id", alice.id)).data).toHaveLength(1);
  });

  it("completing a repeating task makes the next one, with its subtasks and places", async () => {
    await ok(admin.from("tasks").update({ recurrence_rule: "FREQ=WEEKLY" }).eq("id", alice.task).select());
    await ok(admin.from("tasks").insert({ user_id: alice.id, title: "step", parent_task_id: alice.task }).select());
    const place = await ok(
      admin.from("locations").insert({ user_id: alice.id, name: "Shop", latitude: 1, longitude: 1, radius_meters: 100 }).select("id").single()
    );
    await ok(admin.from("task_locations").insert({ task_id: alice.task, location_id: place.id, trigger_type: "enter" }).select());

    await call(await hosted(alice), "complete_task", { id: alice.task });

    const next = (await ok(
      admin.from("tasks").select("*, task_locations(location_id)").eq("repeated_from", alice.task).single()
    )) as Record<string, unknown>;
    expect(next).toMatchObject({ user_id: alice.id, task_locations: [{ location_id: place.id }] });
    expect((await admin.from("tasks").select("title").eq("parent_task_id", next.id)).data).toEqual([{ title: "step" }]);
    // `place_task` put it directly after the one it replaces, not first.
    expect(next.sort_order as number).toBeGreaterThan((await rowOf(alice.task)).sort_order as number);
  });

  it("ticking a shopping item records it in the pantry", async () => {
    // `record_pantry_buy` uses auth.uid(), which is null for the service role,
    // so this never worked over MCP before.
    const milk = (client: SupabaseClient) =>
      ok(client.from("tasks").insert({ user_id: alice.id, title: "Milk", project_id: alice.list }).select("id").single());
    const pantry = () => admin.from("list_pantry").select("term").eq("user_id", alice.id);

    await call(await direct(admin, alice.id), "complete_task", { id: (await milk(admin)).id });
    await new Promise((r) => setTimeout(r, 1000));
    expect((await pantry()).data).toEqual([]);

    await call(await hosted(alice), "complete_task", { id: (await milk(admin)).id });
    await expect.poll(async () => (await pantry()).data).toEqual([{ term: "milk" }]);
  });

  it("refuses to file a task into another user's project", async () => {
    // Foreign keys skip row-level security, so `referenceError` does this.
    const client = await hosted(alice);
    expect(await call(client, "create_task", { title: "x", project_id: bob.project })).toContain("no project");
    expect(await call(client, "update_task", { id: bob.task, title: "x" })).toMatch(/^Error/);
  });

  it("answers with errors, not rows, when Supabase does not trust the key", async () => {
    // The state before the imported key is rotated in.
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    process.env.SUPABASE_JWT_SIGNING_KEY = JSON.stringify({
      ...privateKey.export({ format: "jwk" }),
      kid: randomUUID(),
    });
    const text = await call(await hosted(alice), "list_tasks");
    expect(text).toMatch(/^Error/);
  });
});

describe("calendar_drain_tick", () => {
  const sql = (query: string) =>
    JSON.parse(
      execFileSync(
        "supabase",
        ["db", "query", query, "-o", "json", "--agent", "no", "--workdir", inject("workdir")],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
      )
    ) as Record<string, unknown>[];

  it("cannot be called by a client", async () => {
    const anon = createClient(url, inject("publishableKey"), { auth: { persistSession: false } });
    for (const client of [anon, createUserScopedSupabase(alice.id)]) {
      const { error } = await client.rpc("calendar_drain_tick");
      expect(error?.code).toBe("42501");
    }
  });

  it("still runs from pg_cron", async () => {
    // Only runs from now on, so one from before the revoke cannot pass this.
    const since = sql("select now()::text as t")[0]!.t as string;
    await expect
      .poll(
        () =>
          sql(
            `select distinct d.status, d.username from cron.job_run_details d join cron.job j using (jobid)
              where j.jobname = 'do-done-calendar-drain' and d.status not in ('starting', 'running')
                and d.start_time > '${since}'`
          ),
        { timeout: 75_000, interval: 5_000 }
      )
      .toEqual([{ status: "succeeded", username: "postgres" }]);
  }, 90_000);
});
