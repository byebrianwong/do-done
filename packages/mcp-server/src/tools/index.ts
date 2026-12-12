import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SupabaseClient } from "@do-done/api-client";
import { TasksApi, ProjectsApi } from "@do-done/api-client";
import { generateFocusList, generateWeeklySummary } from "@do-done/task-engine";
import type { Task } from "@do-done/shared";
import {
  TaskStatus,
  TaskPriority,
  TASK_DESCRIPTION_MAX_LENGTH,
} from "@do-done/shared";
import { executeOrganize } from "../organize.js";
import { createClock } from "../clock.js";
import {
  addDaysISO,
  buildAgenda,
  describeNextOccurrence,
  describeTask,
  renderAgenda,
  summarizeTaskDates,
  toTaskResult,
} from "../dates.js";
import { toProjectResult } from "../projects.js";
import { registerGardenTools } from "./garden.js";

/**
 * The one paragraph every date-touching tool description leads with. DoDone has
 * two date fields and they are not interchangeable; a caller that assumes
 * "dated" means `deadline_date` will report a fully planned week as having
 * nothing on it, because almost every DoDone task carries a scheduled_date and
 * almost none carries a deadline_date.
 */
const DATE_MODEL =
  "DoDone has TWO date fields. `scheduled_date` is the day the user plans to DO the task — " +
  "this is the field the app schedules by, and what the user means by 'today', 'tomorrow', " +
  "'this week', or by asking what they have on. `deadline_date` is a hard external deadline " +
  "and is rarely set. Never report a task as undated because it has no deadline_date.";

const EMPTY_FIELDS = "A field with no value is left out of the task.";

/** What PostgREST answers when `.single()` matches no row. */
const NO_ROWS = "PGRST116";

/**
 * A failed write to one task, in words. A task in another account matches no
 * row either, and gets the same answer as an id that does not exist.
 */
function taskWriteError(error: Error): string {
  return (error as { code?: string }).code === NO_ROWS
    ? "Error: no task with that id."
    : `Error: ${error.message}`;
}

/** A calendar date, the shape every date column in DoDone stores. */
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Expected a YYYY-MM-DD calendar date");

/** A 24-hour wall-clock time; seconds tolerated because Postgres emits them. */
const isoTime = z
  .string()
  .regex(/^\d{2}:\d{2}(:\d{2})?$/, "Expected an HH:MM time of day");

export function registerTools(
  server: McpServer,
  supabase: SupabaseClient,
  userId: string
) {
  const tasks = new TasksApi(supabase, userId);
  const projects = new ProjectsApi(supabase, userId);
  // Resolves the user's calendar day through their timezone preference — the
  // process clock is UTC on the hosted transport. See ../clock.ts.
  const clock = createClock(supabase, userId);

  /**
   * Bring statuses up to date before a read, so an MCP client sees the same
   * list the apps do. If the user has status↔schedule sync switched on, a task
   * whose scheduled day arrived overnight is still sitting at its old status
   * until *something* sweeps — and an agent asking "what's next?" is exactly
   * the caller that would be misled by it. A no-op (and a single early return)
   * when the setting is off, which is the default.
   */
  const freshenStatuses = async () => {
    await tasks.syncScheduledToStatus().catch(() => {
      // Reporting the list matters more than syncing it.
    });
  };

  /**
   * Check that the project and parent a write names belong to this user.
   *
   * The foreign keys only check that the rows exist, and RLS does not apply to
   * them, on either transport. Without this a caller could file a task into
   * another account's project or under another account's task. Returns the
   * message to answer with, or null when both are fine.
   */
  const referenceError = async (refs: {
    project_id?: string | null;
    parent_task_id?: string;
  }): Promise<string | null> => {
    const [project, parent] = await Promise.all([
      refs.project_id ? projects.getById(refs.project_id) : null,
      refs.parent_task_id ? tasks.getById(refs.parent_task_id) : null,
    ]);
    for (const [found, what] of [
      [project, "project"],
      [parent, "parent task"],
    ] as const) {
      if (!found || found.data) continue;
      const code = (found.error as { code?: string } | null)?.code;
      return found.error && code !== NO_ROWS
        ? `Error: ${found.error.message}`
        : `Error: no ${what} with that id.`;
    }
    return null;
  };

  server.tool(
    "list_tasks",
    `List tasks with optional filters for status, project, priority, date windows, and search. ${DATE_MODEL} ` +
      "Use scheduled_after/scheduled_before to filter by the planned day and deadline_after/deadline_before for deadlines. " +
      "For 'what do I have today / this week', prefer get_agenda — it also surfaces overdue work, which a " +
      "plain date window silently excludes. Every returned task carries a `dates` block resolving its dates " +
      "against the user's real today. " +
      EMPTY_FIELDS,
    {
      status: TaskStatus.optional(),
      project_id: z.string().uuid().optional(),
      priority: TaskPriority.optional(),
      scheduled_after: isoDate
        .optional()
        .describe("Only tasks planned on or after this date (scheduled_date)."),
      scheduled_before: isoDate
        .optional()
        .describe("Only tasks planned on or before this date (scheduled_date)."),
      deadline_after: isoDate
        .optional()
        .describe("Only tasks with a deadline on or after this date."),
      deadline_before: isoDate
        .optional()
        .describe("Only tasks with a deadline on or before this date."),
      search_query: z.string().optional(),
      tags: z
        .array(z.string())
        .optional()
        .describe(
          "Only tasks carrying at least one of these tags. Matched exactly, " +
            "including case — call list_tags for the user's real tags rather " +
            "than guessing at a spelling."
        ),
      limit: z.number().int().positive().max(100).default(50),
    },
    async (params) => {
      await freshenStatuses();
      const [{ data, error }, { todayISO, timezone }] = await Promise.all([
        tasks.list({ ...params, offset: 0 }),
        clock.now(),
      ]);
      if (error) return { content: [{ type: "text" as const, text: `Error: ${error.message}` }] };
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                today: todayISO,
                timezone,
                count: data.length,
                tasks: data.map((task) => toTaskResult(task, todayISO)),
              }
            ),
          },
        ],
      };
    }
  );

  server.tool(
    "create_task",
    `Create a new task with title and optional details. ${DATE_MODEL} ` +
      "To schedule a task ('do this Friday', 'add it to today') set scheduled_date — setting deadline_date instead " +
      "puts it nowhere the user looks. Pass parent_task_id to make it a subtask — it inherits the parent's " +
      "project automatically (override by also passing project_id).",
    {
      title: z.string().min(1).max(500),
      description: z.string().max(TASK_DESCRIPTION_MAX_LENGTH).optional(),
      status: z
        .enum(["inbox", "later", "not_started", "next", "in_progress"])
        .optional(),
      priority: TaskPriority.optional(),
      project_id: z.string().uuid().optional(),
      scheduled_date: isoDate
        .optional()
        .describe(
          "The day the user plans to do this (YYYY-MM-DD). This is how a task gets scheduled."
        ),
      scheduled_time: isoTime
        .optional()
        .describe("Optional time of day for scheduled_date, HH:MM."),
      deadline_date: isoDate
        .optional()
        .describe(
          "Hard deadline (YYYY-MM-DD). Only set this for a real external deadline; it does not schedule the task."
        ),
      deadline_time: isoTime.optional().describe("Deadline time of day, HH:MM."),
      duration_minutes: z.number().int().positive().optional(),
      tags: z.array(z.string()).optional(),
      // Parent task for a subtask. Omit for a top-level task. The subtask
      // inherits the parent's project when project_id isn't given; nesting is
      // capped at 3 levels (a DB trigger rejects a deeper parent).
      parent_task_id: z.string().uuid().optional(),
    },
    async (params) => {
      const badReference = await referenceError(params);
      if (badReference) return { content: [{ type: "text" as const, text: badReference }] };
      const { data, error } = await tasks.create(params);
      if (error) return { content: [{ type: "text" as const, text: `Error: ${error.message}` }] };
      // Echo the dates back resolved against today, so a mis-set date
      // ("2027-08-03") is visible in the confirmation instead of a week later.
      const { todayISO } = await clock.now();
      const dates = data ? summarizeTaskDates(data, todayISO).summary : null;
      return {
        content: [
          {
            type: "text" as const,
            text: `Created task: ${data?.title} (${data?.id})${dates ? ` — ${dates}` : ""}`,
          },
        ],
      };
    }
  );

  server.tool(
    "update_task",
    `Update an existing task's fields. ${DATE_MODEL} ` +
      "Rescheduling ('move it to tomorrow', 'do it Friday instead') means setting scheduled_date. " +
      "Pass null to clear a date.",
    {
      id: z.string().uuid(),
      title: z.string().min(1).max(500).optional(),
      description: z.string().max(TASK_DESCRIPTION_MAX_LENGTH).nullable().optional(),
      status: TaskStatus.optional(),
      priority: TaskPriority.optional(),
      project_id: z.string().uuid().nullable().optional(),
      scheduled_date: isoDate
        .nullable()
        .optional()
        .describe(
          "The day the user plans to do this (YYYY-MM-DD), or null to unschedule."
        ),
      scheduled_time: isoTime
        .nullable()
        .optional()
        .describe("Time of day for scheduled_date, HH:MM, or null to clear."),
      deadline_date: isoDate
        .nullable()
        .optional()
        .describe("Hard deadline (YYYY-MM-DD), or null to clear."),
      deadline_time: isoTime.nullable().optional(),
      duration_minutes: z.number().int().positive().nullable().optional(),
      tags: z.array(z.string()).optional(),
    },
    async ({ id, ...updates }) => {
      const badReference = await referenceError(updates);
      if (badReference) return { content: [{ type: "text" as const, text: badReference }] };
      const result = await tasks.update(id, updates);
      const { data, error } = result;
      if (error) return { content: [{ type: "text" as const, text: taskWriteError(error) }] };
      const { todayISO } = await clock.now();
      const dates = data ? summarizeTaskDates(data, todayISO).summary : null;
      const repeat = describeNextOccurrence(result, todayISO);
      return {
        content: [
          {
            type: "text" as const,
            text:
              `Updated task: ${data?.title} (${data?.id})${dates ? ` — ${dates}` : ""}` +
              (repeat ? `\n${repeat}` : ""),
          },
        ],
      };
    }
  );

  server.tool(
    "complete_task",
    "Mark a task as done. If the task repeats (it has a recurrence_rule), the completed task stays done and its next occurrence is created as a new task with its own id; " +
      "the result names that task and its scheduled_date.",
    { id: z.string().uuid() },
    async ({ id }) => {
      const result = await tasks.complete(id);
      const { data, error } = result;
      if (error) return { content: [{ type: "text" as const, text: taskWriteError(error) }] };
      const { todayISO } = await clock.now();
      const repeat = describeNextOccurrence(result, todayISO);
      return {
        content: [
          {
            type: "text" as const,
            text: `Completed task: ${data?.title}` + (repeat ? `\n${repeat}` : ""),
          },
        ],
      };
    }
  );

  server.tool(
    "search_tasks",
    `Search the user's tasks by words in the title or description. ${DATE_MODEL} ` +
      "`tasks` holds the tasks that contain every word (plurals and verb endings are ignored). " +
      "`near_misses` holds tasks that do not contain the words but have a similar title: a misspelling " +
      "(\"Natura\" for \"Natera\") or part of a word (\"nater\"). A near-miss is a guess. Check its title " +
      "before treating it as the task the user means, and ask before changing one. " +
      "`near_misses` is left out when there are none. " +
      "Search one or two distinctive words rather than a whole sentence, because every word has to match. " +
      "\"Quotes\" match a phrase, `or` matches either side and `-word` excludes a word; a query using any of " +
      "those returns no near-misses. " +
      "Results carry a `dates` block resolved against the user's real today. " +
      EMPTY_FIELDS,
    { query: z.string().min(1) },
    async ({ query }) => {
      const [{ data, nearMissIds, error }, { todayISO, timezone }] = await Promise.all([
        tasks.search(query),
        clock.now(),
      ]);
      if (error) return { content: [{ type: "text" as const, text: `Error: ${error.message}` }] };
      // Two lists rather than a flag on each task, so a client that only reads
      // `tasks` never takes a similar title for a match.
      const near = new Set(nearMissIds);
      const matches = data.filter((task) => !near.has(task.id));
      const nearMisses = data.filter((task) => near.has(task.id));
      return {
        content: [
          {
            type: "text" as const,
            text: data.length > 0
              ? JSON.stringify(
                  {
                    today: todayISO,
                    timezone,
                    count: matches.length,
                    tasks: matches.map((task) => toTaskResult(task, todayISO)),
                    ...(nearMisses.length > 0 && {
                      near_misses: nearMisses.map((task) => toTaskResult(task, todayISO)),
                    }),
                  }
                )
              : "No tasks found matching your query.",
          },
        ],
      };
    }
  );

  server.tool(
    "get_agenda",
    `What is on for a day or a range of days — the tool to answer "what do I have today?", ` +
      `"what have I got on tomorrow?", "what's coming up this week?". ${DATE_MODEL} ` +
      "Returns everything overdue, then one section per day listing the tasks scheduled (scheduled_date) " +
      "on it or with a deadline (deadline_date) falling on it, all resolved against the user's real " +
      "calendar day in their own timezone. " +
      "Tasks with no date at all are never listed here — use list_tasks for those.",
    {
      start_date: isoDate
        .optional()
        .describe("First day of the window, YYYY-MM-DD. Defaults to today."),
      days: z
        .number()
        .int()
        .min(1)
        .max(31)
        .default(1)
        .describe("How many days from start_date to cover. 7 for a week."),
      include_overdue: z
        .boolean()
        .default(true)
        .describe(
          "Include the overdue section. Overdue work is dated in the past, so a date window alone would hide it."
        ),
    },
    async ({ start_date, days, include_overdue }) => {
      await freshenStatuses();
      const { todayISO, timezone } = await clock.now();
      const startISO = start_date ?? todayISO;
      const endISO = addDaysISO(startISO, days - 1);

      const [window, overdue] = await Promise.all([
        tasks.getDatedBetween(startISO, endISO),
        include_overdue
          ? tasks.getOverdue(todayISO)
          : Promise.resolve({ data: [] as Task[], error: null as Error | null }),
      ]);
      const error = window.error ?? overdue.error;
      if (error) return { content: [{ type: "text" as const, text: `Error: ${error.message}` }] };

      // Both queries can return the same row (a task dated in the past that is
      // also inside the window when the caller asks about past days), so the
      // agenda is built from the union and dedupes by id.
      const byId = new Map<string, (typeof window.data)[number]>();
      for (const task of [...overdue.data, ...window.data]) byId.set(task.id, task);

      const agenda = buildAgenda([...byId.values()], {
        todayISO,
        timezone,
        startISO,
        days,
        includeOverdue: include_overdue,
      });

      return { content: [{ type: "text" as const, text: renderAgenda(agenda) }] };
    }
  );

  server.tool(
    "get_focus_tasks",
    `Get today's prioritized focus list — the handful of tasks to work on right now, ranked by urgency. ${DATE_MODEL} ` +
      "This is a ranking, not a date query: it can include undated tasks and omit dated ones. " +
      "For 'what do I have on today', call get_agenda instead.",
    {},
    async () => {
      await freshenStatuses();
      const [{ data: allTasks, error }, { todayISO, timezone }] =
        await Promise.all([
          tasks.list({ limit: 100, offset: 0 }),
          clock.now(),
        ]);
      if (error) return { content: [{ type: "text" as const, text: `Error: ${error.message}` }] };

      const focusList = generateFocusList(allTasks);
      const formatted = focusList
        .map((t, i) => `${i + 1}. ${describeTask(t, todayISO)}`)
        .join("\n");

      return {
        content: [
          {
            type: "text" as const,
            text: focusList.length > 0
              ? `Today is ${todayISO} in ${timezone}.\n\nFocus tasks:\n\n${formatted}`
              : "No focus tasks — your plate is clear!",
          },
        ],
      };
    }
  );

  server.tool(
    "get_weekly_summary",
    "Get a summary of this week's task activity, completion stats, and patterns",
    {},
    async () => {
      const { data: allTasks, error } = await tasks.list({
        limit: 100,
        offset: 0,
      });
      if (error) return { content: [{ type: "text" as const, text: `Error: ${error.message}` }] };

      const summary = generateWeeklySummary(allTasks);
      const text = [
        `## Weekly Summary`,
        ``,
        `- Completed: ${summary.completed_count} tasks`,
        `- Created: ${summary.created_count} tasks`,
        `- Completion rate: ${Math.round(summary.completion_rate * 100)}%`,
        `- Overdue: ${summary.overdue_count} tasks`,
        summary.most_productive_day
          ? `- Most productive day: ${summary.most_productive_day}`
          : "",
        ``,
        `### Priority breakdown`,
        `- P1 (Urgent): ${summary.priority_distribution.p1}`,
        `- P2 (High): ${summary.priority_distribution.p2}`,
        `- P3 (Medium): ${summary.priority_distribution.p3}`,
        `- P4 (Low): ${summary.priority_distribution.p4}`,
      ]
        .filter(Boolean)
        .join("\n");

      return { content: [{ type: "text" as const, text }] };
    }
  );

  server.tool(
    "organize_tasks",
    "Execute bulk task operations described in natural language. Supported: 'archive done tasks older than N days', 'set all overdue tasks to p1', 'complete all p4 tasks', 'archive overdue tasks'. " +
      "Overdue means an open task whose scheduled_date or deadline_date is before the user's today, the same rule as the app's Overdue section. " +
      "An instruction that names no status (done, completed, cancelled, inbox, overdue) matches open tasks only.",
    { instructions: z.string().min(1) },
    async ({ instructions }) => {
      const { todayISO } = await clock.now();
      const outcome = await executeOrganize(tasks, instructions, todayISO);
      if (!outcome.ok) {
        return {
          content: [{ type: "text" as const, text: `Error: ${outcome.error}` }],
        };
      }
      const { result, parsed } = outcome;
      // No status word means open tasks, so say so rather than leave it out.
      const filterDesc = Object.entries({ status: "open", ...parsed.filter })
        .map(([k, v]) => `${k}=${v}`)
        .join(", ");
      const actionDesc =
        parsed.action.kind === "set_priority"
          ? `set_priority → ${parsed.action.priority}`
          : parsed.action.kind === "set_status"
            ? `set_status → ${parsed.action.status}`
            : parsed.action.kind;
      const lines = [
        `Parsed: ${actionDesc} where ${filterDesc}`,
        `Matched: ${result.matched} task${result.matched === 1 ? "" : "s"}`,
        `Applied: ${result.applied}`,
      ];
      if (result.preview.length > 0) {
        lines.push("", "Affected tasks:");
        for (const title of result.preview) lines.push(`  - ${title}`);
        if (result.matched > result.preview.length) {
          lines.push(
            `  ... and ${result.matched - result.preview.length} more`
          );
        }
      }
      if (result.errors.length > 0) {
        lines.push(
          "",
          `${result.errors.length} error${result.errors.length === 1 ? "" : "s"}:`
        );
        for (const e of result.errors) lines.push(`  ! ${e}`);
      }
      return {
        content: [{ type: "text" as const, text: lines.join("\n") }],
      };
    }
  );

  server.tool(
    "list_projects",
    "List the user's projects in their current display order (the order chosen via drag-to-reorder). Returns each project's id, name, color, icon, and sort_order — call this first to get the ids needed by reorder_projects.",
    {},
    async () => {
      const { data, error } = await projects.list();
      if (error) return { content: [{ type: "text" as const, text: `Error: ${error.message}` }] };
      return {
        content: [
          {
            type: "text" as const,
            text:
              data.length > 0
                ? JSON.stringify(data.map(toProjectResult))
                : "No projects yet.",
          },
        ],
      };
    }
  );

  server.tool(
    "list_tags",
    "List every tag the user has, with how many tasks carry each (open and total), busiest first. " +
      "Tags are a free-form label on a task — there is no tag list to pick from, so a tag only exists " +
      "while some task carries it, and matching is exact including case (#Work and #work are two tags). " +
      "Call this before filtering by tag with list_tasks: it is the only way to know the spellings the " +
      "user actually uses. Tags are not indexed by search_tasks, so a tag name will not turn up there.",
    {},
    async () => {
      const { data, error } = await tasks.listTags();
      if (error) return { content: [{ type: "text" as const, text: `Error: ${error.message}` }] };
      return {
        content: [
          {
            type: "text" as const,
            text:
              data.length > 0
                ? JSON.stringify({ count: data.length, tags: data }, null, 2)
                : "No tags yet.",
          },
        ],
      };
    }
  );

  server.tool(
    "reorder_projects",
    "Set the order projects are shown in everywhere (sidebar, pickers, mobile). Pass ALL of the user's project ids in the desired top-to-bottom order — call list_projects first to get them. Any project omitted from the list keeps its old position value and may end up interleaved, so always send the complete set.",
    {
      ordered_ids: z
        .array(z.string().uuid())
        .min(1)
        .describe(
          "Every project id, in the desired display order (first = top)."
        ),
    },
    async ({ ordered_ids }) => {
      const { error } = await projects.reorder(ordered_ids);
      if (error) return { content: [{ type: "text" as const, text: `Error: ${error.message}` }] };
      return {
        content: [
          {
            type: "text" as const,
            text: `Reordered ${ordered_ids.length} project${ordered_ids.length === 1 ? "" : "s"}.`,
          },
        ],
      };
    }
  );

  // The garden: get_garden (read-only).
  registerGardenTools(server, supabase, userId, clock);
}
