# @do-done/mcp-server

Transport-agnostic MCP server for do-done. Owns every tool and resource; the
transports live elsewhere (`apps/mcp` for stdio, `apps/web` for HTTP).

## Key Files
- `src/index.ts` — `createDoDoneServer({ supabase, userId, baseUrl? })`, the
  shared factory, plus `SERVER_INSTRUCTIONS` (sent at initialization)
- `src/icon.ts` — the DoDone mark advertised as the server's `icons`
- `src/tools/index.ts` — 9 task tools (list_tasks, create_task, update_task,
  complete_task, search_tasks, get_agenda, get_focus_tasks, get_weekly_summary,
  organize_tasks) + 2 project tools (list_projects, reorder_projects) +
  list_tags
- `src/tools/garden.ts` — `get_garden`, read-only. The garden grows from
  `garden_days`, which only a database trigger writes, so no tool can grow it
- `src/resources/index.ts` — 4 resources: tasks://inbox, tasks://today,
  tasks://upcoming, tasks://projects
- `src/dates.ts` — pure date rendering + agenda bucketing (tested)
- `src/clock.ts` — resolves the user's calendar day from their timezone pref
- `src/organize.ts` — the `organize_tasks` implementation
- `src/projects.ts` — `toProjectResult`, the project fields clients are given

Task status/priority enums in the tool schemas reuse `TaskStatus` /
`TaskPriority` from `@do-done/shared` so they can't drift from the canonical
schema.

## Dates

This surface exists to prevent one specific failure: a client is asked "what have
I got on today?", looks for a deadline, finds none, and answers "nothing is
dated" — while the user is looking at a full Today screen. DoDone schedules on
**`scheduled_date`**; `deadline_date` is a rarely-set hard deadline. The columns
used to be named `when_date` / `due_date`, which is what made the mistake so easy
to make; they were renamed in `20260804000001_rename_task_date_fields.sql`, and
the word "due" is deliberately absent from everything this server emits. Four
things enforce the model:

- **`SERVER_INSTRUCTIONS`** states the two-field model at initialization, and
  the `DATE_MODEL` blurb repeats it in every date-touching tool description. A
  client that has already picked a tool has stopped reading descriptions, and
  one that reads only descriptions never sees the instructions — hence both.
- **Every date is emitted with its relative reading** (`"today"`,
  `"in 4 days"`, `overdue`) alongside the user's real `today`, so no caller has
  to compare a bare `2026-08-03` against its own guess at the date.
- **`get_agenda`** is the date query: overdue + one section per day, covering
  both fields. `get_focus_tasks` is an urgency *ranking* and answers a different
  question — its description says so, because it was previously the tool clients
  reached for when asked about today.
- **The field names carry the meaning on their own.** `scheduled_date` and
  `deadline_date` need no gloss. That is what the rename bought: a caller that
  ignores every paragraph above still cannot read one as the other.

`src/clock.ts` resolves "today" through `user_preferences.timezone`, never the
process clock: the hosted transport runs in UTC, so for a user behind UTC every
"today" answer shifted a day for the last few hours of their evening. The
timezone is cached per server instance; the *day* is recomputed per call, since
the stdio process sits through midnight.

Date arithmetic in `src/dates.ts` parses `YYYY-MM-DD` at UTC midnight, so a DST
boundary inside a span can't round a day count off by one.

## organize_tasks

`organize_tasks` applies one bulk instruction ("set all overdue to p1") to every
matching task. Three rules. The first two fixed it missing tasks; the third
keeps it off finished ones:

- **"Overdue" is the app's rule**: open, with a `scheduled_date` or a
  `deadline_date` before the user's today (`isOverdueOn` with the day from
  `src/clock.ts`). It used to read `deadline_date` alone, against the process
  clock, so it matched almost nothing in the Overdue section.
- **It reads every candidate row.** It pages `list()` one status at a time until
  a page comes back empty, and writes nothing until it has read everything. It
  used to read the first 100 rows by `sort_order` and stop.
- **No status word means open tasks.** Done and cancelled tasks are matched only
  when the instruction names them. Without this, lifting the 100-row cap would
  have let "archive all p4 tasks" cancel every finished p4 task in the account.

## Tags

`list_tags` is the only way an agent learns the tags that exist: they are a
bare `text[]` on the task with no table behind them, and **`search_tasks` does
not find them** — the `fts` column covers title and description only. Its
description says both, because a client that guesses `#Work` when the user
writes `#work` gets an empty list and no hint why: matching is exact, right
down through `list_tasks`' `tags` filter to PostgREST's `overlaps`.

`create_task`/`update_task` have always accepted `tags`, so until now the
server could write a facet it could not read back.

## Scoping

Every registrar takes `(server, supabase, userId)` and constructs its API
objects up front, so a server instance is permanently bound to one user. Hosted
callers therefore build a **new server per authenticated request** rather than
sharing a process-wide instance — cheap, and the only safe thing to do once the
endpoint is multi-user.

**The two transports hold different clients.**

| Transport | Client | What separates two accounts |
| --- | --- | --- |
| Hosted (`apps/web`) | `createUserScopedSupabase(userId)` | Row-level security, and the `user_id` filters |
| stdio (`apps/mcp`) | the service role, on the user's own machine | Only the `user_id` filters |

So every query still needs its `user_id` filter. Without one it works in the apps
and on the hosted endpoint, where row-level security covers for it, and returns
everyone's rows over stdio.

Both transports used the service role until December 2026, and a missing filter
did leak. `TasksApi.search`, `getById` and `update` had no filter, so
`search_tasks` returned other accounts' tasks, and `update_task` and
`complete_task` would write to any task whose id the caller had.

- **`TasksApi.base()` applies the filter**, and every task read starts there.
  Writes to one task by id go through `updateOne`, which applies it too.
- **`create_task` and `update_task` check `project_id` and `parent_task_id`**
  before writing (`referenceError`). A foreign key only checks that the row
  exists, not whose it is, and it skips row-level security, so the hosted
  endpoint needs this check too.
- **`place` and `adoptOrder` are not safe to expose as tools.** They call SQL
  functions that take the user from the task they are handed. Row-level security
  stops that on the hosted endpoint, but not over stdio. No tool calls them with
  an id from a client today.
- **A SQL function a tool calls must work as `authenticated`.** Grant it EXECUTE,
  and make it SECURITY INVOKER, or row-level security does not apply inside it.
- `packages/api-client/src/tasks-scope.test.ts` runs the API against two
  accounts with no RLS. Add a new read or write to it.
- `apps/web/integration/mcp-rls.test.ts` (`pnpm --filter web test:mcp`) runs every
  tool and resource through the hosted route against a real Supabase, and checks
  that a missing filter leaks nothing. Its tool list fails when a tool is added
  without being covered.

Ticking a shopping item off over the hosted endpoint now records it in the
pantry. `record_pantry_buy` uses `auth.uid()`, which is null for the service role,
so it never worked before. It still does not over stdio.

## What a task result contains

`toTaskResult` (`src/dates.ts`) lists the columns to send. It is an allowlist,
so a new column on `tasks` stays out until someone adds it. Results used to be
the whole row, which sent the `fts` search index, the calendar sync fields, the
sort key and the owner with every task.

Empty fields are left out and the JSON is not indented, because most tasks have
most fields empty. `dates.summary` still says "no date set", so a missing
`scheduled_date` is not ambiguous.

## Search

Search text is parsed as `websearch`: words are ANDed, and quotes, `or` and
`-word` work. It used to go to Postgres's raw `to_tsquery`, which rejects a
plain space, so every search of two or more words returned a syntax error.

**`search_tasks` returns two lists.** `tasks` holds the full-text matches: every
word is in the title or description, as a whole word after stemming.
`near_misses` holds tasks whose title is only close to the words: "Natura" or
"nater" for "Natera". They are separate so that a client reading `tasks` never
takes a similar title for a match. `count` counts `tasks` only, and
`near_misses` is left out when it is empty.

Both come from one database function, also called `search_tasks`
(`supabase/migrations/20261212000001_search_tasks_fuzzy.sql`), through
`TasksApi.search`. The apps use it too. The rules:

- **The function takes the user id and filters on it.** This server's client
  bypasses RLS, so that filter is what keeps accounts apart. Do not replace it
  with `auth.uid()`, which is null for a service-role client. The function is
  SECURITY INVOKER, so for a client signed in as the user, RLS applies as well.
- **Every word has to be close to a word in the title.** A title word is close
  when it starts with the query word. A query word of four letters or more may
  also sit inside a title word, or be a misspelling of it (trigram similarity of
  0.33 or more).
- **Some misspellings are still missed.** A wrong letter in the middle of a word
  of four letters or fewer is not found, and neither is a misspelled word that
  appears only in a description.
- **Quotes, `or` and `-word` turn near-misses off**, because they ask for an
  exact match.
- **Without the function, search is full-text only.** `TasksApi.search` falls
  back when the database does not have it yet, so the code can deploy before the
  migration. Any other error is reported.

`packages/api-client/src/search-tasks-sql.test.ts` runs the migration in an
in-process Postgres with two accounts. Change the function in a new migration,
and point that test at it.

## Branding

The `Implementation` block is what a client draws in its connector list, so it
carries more than `name`/`version`:

- `name` stays `do-done` — it is the protocol id clients key their config on.
- `title` is `DoDone`, the brand as humans read it.
- `icons` comes from `src/icon.ts`. Declaring nothing here is why the connector
  used to render a stock star: the client had no artwork and fell back to a
  placeholder. Two entries are offered — the hosted `<baseUrl>/icon.png` (the
  same app icon the site serves; reachable anonymously because the auth proxy's
  matcher excludes `.png`) and a self-contained `data:` SVG, which is all the
  stdio server can offer since it has no public URL.

`baseUrl` is branding-only; the HTTP route passes `getBaseUrl(request)`, stdio
omits it.

## MCP SDK Patterns
- `new McpServer({ name, title, version, icons }, { instructions })` for server
  creation
- `server.tool(name, description, zodSchema, handler)` for tool registration
- `server.resource(name, uri, handler)` for resource registration
- Use `console.error()` for logging — never `console.log`, since under stdio
  transport stdout carries the MCP protocol itself
