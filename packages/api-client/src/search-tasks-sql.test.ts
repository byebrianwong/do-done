import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TasksApi } from "./tasks.js";

/**
 * Runs the `search_tasks` migration in a real Postgres (PGlite, in-process)
 * with two accounts in it. The scoping lives in the SQL, so a stubbed client
 * cannot show that it works.
 *
 * The `tasks` table here has only the columns the function reads. The roles and
 * `auth.uid()` stand in for Supabase's.
 */

const ME = "00000000-0000-0000-0000-00000000000a";
const OTHER = "00000000-0000-0000-0000-00000000000b";

const MIGRATION = readFileSync(
  new URL(
    "../../../supabase/migrations/20261212000001_search_tasks_fuzzy.sql",
    import.meta.url
  ),
  "utf8"
);

const SCHEMA = `
  create schema extensions;
  create schema auth;
  create role anon;
  create role authenticated;
  create role service_role bypassrls;
  grant usage on schema extensions, auth to anon, authenticated, service_role;
  -- Supabase grants EXECUTE on new functions to all three, so the migration
  -- has to take anon's away.
  alter default privileges in schema public
    grant execute on functions to anon, authenticated, service_role;
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  create table tasks (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null,
    title text not null,
    description text,
    is_list_item boolean not null default false,
    deleted_at timestamptz,
    sort_order double precision not null default 0,
    fts tsvector generated always as (
      setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
      setweight(to_tsvector('english', coalesce(description, '')), 'B')
    ) stored
  );
  alter table tasks enable row level security;
  create policy tasks_select on tasks
    for select to authenticated using (user_id = auth.uid());
  grant select on tasks to anon, authenticated, service_role;
`;

let pg: PGlite;

beforeAll(async () => {
  pg = new PGlite({ extensions: { pg_trgm } });
  await pg.exec(SCHEMA);
  await pg.exec(MIGRATION);
  await pg.exec(`
    insert into tasks (user_id, title, description, deleted_at, is_list_item) values
      ('${ME}', 'Pay Natera bill', null, null, false),
      ('${ME}', 'Call the lab', 'about Natera results', null, false),
      ('${ME}', 'Natera deleted', null, now(), false),
      ('${ME}', 'Natera list item', null, null, true),
      ('${ME}', 'Receive package', null, null, false),
      ('${ME}', 'Clean garden', null, null, false),
      ('${ME}', 'Wash the car', null, null, false),
      ('${OTHER}', 'Natera secret', null, null, false);
  `);
}, 60_000);

afterAll(() => pg?.close());

beforeEach(async () => {
  await pg.exec("reset role; select set_config('test.uid', '', false);");
});

/** A `TasksApi` whose `rpc` runs against the database, as PostgREST would. */
function apiFor(userId: string): TasksApi {
  const client = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      expect(name).toBe("search_tasks");
      const { rows } = await pg.query(
        `select to_jsonb(r.task) as task, r.near_miss
           from search_tasks($1, $2, $3) r`,
        [args.p_user, args.p_query, args.p_limit]
      );
      return { data: rows, error: null };
    },
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return new TasksApi(client as any, userId);
}

/** Titles found, with "~" in front of a near-miss. */
async function find(query: string, userId = ME): Promise<string[]> {
  const { data, nearMissIds } = await apiFor(userId).search(query);
  return data.map((t) => (nearMissIds.includes(t.id) ? "~" : "") + t.title);
}

describe("which tasks a search finds", () => {
  it.each([
    ["a misspelling", "Natura", ["~Pay Natera bill"]],
    ["the start of a word", "Nater", ["~Pay Natera bill"]],
    ["the middle of a word", "tera", ["~Pay Natera bill"]],
    ["swapped letters", "recieve", ["~Receive package"]],
    ["a misspelling beside a correct word", "pay the natura", ["~Pay Natera bill"]],
  ])("near-miss: %s", async (_name, query, expected) => {
    expect(await find(query)).toEqual(expected);
  });

  it("puts full-text matches first, title before description", async () => {
    expect(await find("natera")).toEqual(["Pay Natera bill", "Call the lab"]);
  });

  it.each([
    ["every word has to be close", "pay the rent"],
    ["a shared beginning is not a misspelling", "garage"],
    ["short words have to match exactly or begin a word", "cat"],
    ["quotes ask for the exact text", '"natura"'],
    ["so does an excluded word", "natura -rent"],
    ["so does or", "natura or rent"],
    ["nothing to search for", "!!"],
  ])("finds nothing: %s", async (_name, query) => {
    expect(await find(query)).toEqual([]);
  });
});

describe("whose tasks a search finds", () => {
  it("service role: only the account it was asked for", async () => {
    await pg.exec("set role service_role");
    expect(await find("natura", ME)).toEqual(["~Pay Natera bill"]);
    expect(await find("natura", OTHER)).toEqual(["~Natera secret"]);
    expect(await find("natera", OTHER)).toEqual(["Natera secret"]);
  });

  it("signed-in user: their own, and nothing when asking for another's", async () => {
    await pg.exec(`set role authenticated; set test.uid = '${OTHER}'`);
    expect(await find("natura", OTHER)).toEqual(["~Natera secret"]);
    expect(await find("natura", ME)).toEqual([]);
    expect(await find("natera", ME)).toEqual([]);
  });

  it("anon cannot call it", async () => {
    await pg.exec("set role anon");
    await expect(find("natera")).rejects.toThrow(/permission denied/);
  });
});
