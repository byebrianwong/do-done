"use client";

import type {
  CreateLocationInput,
  CreateProjectInput,
  CreateTaskInput,
  DisplayConfig,
  Location,
  PantryEntry,
  Project,
  Task,
  TaskFilterInput,
  TaskAttachment,
  TaskLocationLink,
  TaskLocationLinkRow,
  TaskStatus,
  TriggerType,
  UpdateProjectInput,
  UpdateTaskInput,
} from "@do-done/shared";
import {
  todayLocalISO,
  addDaysLocalISO,
  summarizeTags,
  isListProject,
  learnableTerm,
  splitProjects,
  daysSince,
  storeHints,
  compareTaskOrder,
  rankBetween,
  TASK_ORDER_STEP,
  completionDays,
  nextOccurrenceDates,
  addDaysISO,
  daysBetweenISO,
} from "@do-done/shared";
import type { Aisle, AisleMemory } from "@do-done/shared";
import type {
  AisleTermsApi,
  AttachmentsApi,
  BulkUpdateResult,
  LocationsApi,
  LocationWithPending,
  PantryApi,
  GardenApi,
  ProjectsApi,
  TasksApi,
  UserPrefsApi,
} from "@do-done/api-client";
import {
  QUICK_WIN_PARTIAL_MAX_MINUTES,
  TASK_COMPLETE_EXIT_MS,
  TASK_DELETE_EXIT_MS,
} from "@do-done/shared";
import { DEMO_USER_ID } from "./mode";
import { demoPantryFor } from "./seed";
import { getDemoState, holdDemoNotifications, setDemoState } from "./store";

/**
 * The sandbox's stand-ins for `TasksApi` / `ProjectsApi` / `UserPrefsApi`.
 *
 * They are structural doubles, not subclasses: the real classes hold a
 * `SupabaseClient` and every method is a PostgREST query, so faking the
 * database underneath them would mean reimplementing PostgREST — filter
 * grammar and all — to get back to the same array operations these do
 * directly. Callers get them through the same `getClientTasksApi()` seam and
 * cannot tell the difference, which is the goal: no component knows whether it
 * is in the demo.
 *
 * Every method returns the `{ data, error }` shape the real ones do, so the
 * error branches on the calling side stay live code rather than becoming
 * unreachable in demo mode.
 */

const OPEN_STATUSES_EXCLUDED = new Set(["done", "cancelled", "archived"]);

function ok<T>(data: T): { data: T; error: null } {
  return { data, error: null };
}

function nowISO(): string {
  return new Date().toISOString();
}

/** uuid-shaped id for rows the visitor creates. `crypto.randomUUID` where it exists. */
function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `d0d0d0d0-0000-4000-8000-${Date.now().toString(16).padStart(12, "0")}`;
}

function isOpen(t: Task): boolean {
  return !OPEN_STATUSES_EXCLUDED.has(t.status);
}

/** Effective date used by the dated queries: do-date first, deadline second. */
function datesOf(t: Task): string[] {
  return [t.scheduled_date, t.deadline_date].filter((d): d is string => !!d);
}

const PRIORITY_RANK = { p1: 0, p2: 1, p3: 2, p4: 3 } as const;

function bySortOrder(a: Task, b: Task): number {
  return compareTaskOrder(a, b);
}

function byPriorityThenSort(a: Task, b: Task): number {
  return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || bySortOrder(a, b);
}

class DemoTasksApiImpl {
  /**
   * The live rows — which is every read in this class, because the sandbox
   * soft-deletes exactly as the real API does.
   *
   * That is not fidelity for its own sake: undo *restores* now, so a sandbox
   * that still filtered deleted rows out of the array would be demonstrating a
   * different feature from the one that ships. It is also the one getter every
   * method here already goes through, which makes the filter a single line
   * rather than fifteen — the same argument as `TasksApi.read()`.
   */
  private get tasks(): Task[] {
    return this.liveTasks.filter((t) => t.is_list_item !== true);
  }

  /**
   * Live rows of both kinds. Mirrors `TasksApi.base()` — the two doors below
   * split it, and nothing else may use it.
   */
  private get liveTasks(): Task[] {
    return getDemoState().tasks.filter((t) => !t.deleted_at);
  }

  /**
   * Shopping-list items. The other door, and the mirror of
   * `TasksApi.readItems()`.
   *
   * The sandbox has to carry the isolation itself: `useDemoData` reads the
   * store directly rather than calling `list()`, so a rule enforced only in
   * the real API would show the demo's groceries in the demo's Today.
   */
  private get itemRows(): Task[] {
    return this.liveTasks.filter((t) => t.is_list_item === true);
  }

  /** Including the deleted ones. Only delete, restore and purge may look. */
  private get allTasks(): Task[] {
    return getDemoState().tasks;
  }

  private write(tasks: Task[]) {
    setDemoState({ tasks });
  }

  /**
   * The `task_place_new` trigger, in TypeScript: a top-level task goes first,
   * where the user can see the thing they just typed; a subtask or a list item
   * goes last, like the list it is added to. Deleted rows count, as they do in
   * the database.
   */
  private newRowKey(task: Task): number {
    const keys = this.allTasks.map((t) => t.sort_order);
    if (keys.length === 0) return 0;
    return task.parent_task_id !== null || task.is_list_item
      ? Math.max(...keys) + TASK_ORDER_STEP
      : Math.min(...keys) - TASK_ORDER_STEP;
  }

  /** `task_order_renumber`: respace every key, keeping the order. */
  private renumbered(rows: Task[]): Task[] {
    const rank = new Map(
      [...rows].sort(compareTaskOrder).map((t, i) => [t.id, (i + 1) * TASK_ORDER_STEP])
    );
    return rows.map((t) => ({ ...t, sort_order: rank.get(t.id)! }));
  }

  /**
   * The key `place_task` would give `id`: directly after `after` in the whole
   * order, or directly before `before` without it. Null when the gap has run
   * out; undefined when a neighbour does not exist.
   */
  private placementKey(
    rows: Task[],
    id: string,
    after: string | null,
    before: string | null
  ): number | null | undefined {
    const others = rows.filter((t) => t.id !== id).sort(compareTaskOrder);
    const ref = others.findIndex((t) => t.id === (after ?? before));
    if (ref < 0) return undefined;
    if (after !== null) {
      return rankBetween(others[ref].sort_order, others[ref + 1]?.sort_order ?? null);
    }
    return rankBetween(others[ref - 1]?.sort_order ?? null, others[ref].sort_order);
  }

  /** Mirrors `TasksApi.place` and the `place_task` function behind it. */
  async place(
    id: string,
    neighbors: { after: string | null; before: string | null }
  ): Promise<{ data: number | null; error: Error | null }> {
    const { after, before } = neighbors;
    let rows = this.allTasks;
    const moved = rows.find((t) => t.id === id);
    if (!moved) return { data: null, error: new Error("Task not found") };
    if (after === null && before === null) return ok(moved.sort_order);
    let key = this.placementKey(rows, id, after, before);
    if (key === undefined) return { data: null, error: new Error("Task not found") };
    if (key === null) {
      rows = this.renumbered(rows);
      key = this.placementKey(rows, id, after, before) ?? null;
    }
    if (key === null) return { data: null, error: new Error("No room to place the task") };
    const placed = key;
    this.write(rows.map((t) => (t.id === id ? { ...t, sort_order: placed } : t)));
    return ok(placed);
  }

  /** Mirrors `TasksApi.adoptOrder` and the `adopt_task_order` function. */
  async adoptOrder(orderedIds: string[]): Promise<{ error: Error | null }> {
    if (orderedIds.length === 0) return { error: null };
    let rows = this.allTasks;
    const listed = new Set(orderedIds);
    const keysOf = (all: Task[]) =>
      all.filter((t) => listed.has(t.id)).map((t) => t.sort_order);
    if (keysOf(rows).length !== orderedIds.length) {
      return { error: new Error("Task not found") };
    }
    if (new Set(keysOf(rows)).size < orderedIds.length) rows = this.renumbered(rows);
    const slots = keysOf(rows).sort((a, b) => a - b);
    const dealt = new Map(orderedIds.map((id, i) => [id, slots[i]]));
    this.write(
      rows.map((t) => (dealt.has(t.id) ? { ...t, sort_order: dealt.get(t.id)! } : t))
    );
    return { error: null };
  }

  /**
   * The `task_sync_is_list_item` trigger, in TypeScript.
   *
   * A task is an item exactly when its project is a list. Derived on write
   * rather than read so the flag on the row is the truth, matching the real
   * schema — a demo that computed it at read time would disagree with the app
   * the first time something held a task across a project change.
   */
  private derivedListFlag(projectId: string | null): boolean {
    if (!projectId) return false;
    const project = getDemoState().projects.find((p) => p.id === projectId);
    return isListProject(project);
  }

  /**
   * A write the row plays an animation on top of.
   *
   * Crossing into or out of `done` starts the hold-then-collapse timeline in
   * `useRowExit`, and the list must not re-render underneath it — see
   * `holdDemoNotifications`. The window is the animation's own envelope, and
   * since the write lands a tick after the click that started it, the list
   * always updates just *after* the row has finished leaving rather than during.
   *
   * Deleting needs the same quiet for the same reason, and it is the *only*
   * thing standing between the sandbox and an instant disappearance: in the
   * real app the deleter holds `router.refresh()` for the envelope, but here
   * the write is the refresh and fires synchronously.
   */
  private writeAnimated(tasks: Task[], envelopeMs: number) {
    holdDemoNotifications(envelopeMs);
    this.write(tasks);
  }

  private writeCompletion(tasks: Task[]) {
    this.writeAnimated(tasks, TASK_COMPLETE_EXIT_MS);
  }

  /**
   * Mirrors `TasksApi.createNextOccurrence`: the rows to add when `done`, a
   * repeating task, has just been completed — its next occurrence, placed
   * directly after it, and fresh copies of its subtasks. Also copies its place
   * reminders. Empty when the rule gives no next date, or when an open
   * occurrence from an earlier completion is still there.
   *
   * "Today" is the reader's own day, which is what the seed is dated from.
   */
  private nextOccurrenceRows(done: Task, priorStatus: TaskStatus, rows: Task[]): Task[] {
    const live = rows.filter((t) => !t.deleted_at);
    if (live.some((t) => t.repeated_from === done.id && isOpen(t))) return [];
    const dates = nextOccurrenceDates(done, todayLocalISO());
    if (!dates) return [];
    const fresh = (status: TaskStatus): TaskStatus =>
      status === "in_progress" || status === "done" || status === "cancelled"
        ? "not_started"
        : status;
    const shiftDays =
      dates.scheduled_date && done.scheduled_date
        ? daysBetweenISO(done.scheduled_date, dates.scheduled_date)
        : 0;
    const shift = (d: string | null) => (d && shiftDays ? addDaysISO(d, shiftDays) : d);

    const occurrence: Task = {
      ...done,
      id: newId(),
      status: fresh(priorStatus),
      scheduled_date: dates.scheduled_date,
      scheduled_time: dates.scheduled_date ? done.scheduled_time : null,
      deadline_date: dates.deadline_date,
      deadline_time: dates.deadline_date ? done.deadline_time : null,
      calendar_event_id: null,
      focus_override: null,
      completed_at: null,
      created_at: nowISO(),
      updated_at: nowISO(),
      repeated_from: done.id,
    };
    occurrence.sort_order =
      (occurrence.parent_task_id === null
        ? this.placementKey([...rows, occurrence], occurrence.id, done.id, null)
        : null) ?? this.newRowKey(occurrence);

    const added: Task[] = [occurrence];
    let parents = new Map([[done.id, occurrence]]);
    for (let level = 0; level < 2 && parents.size > 0; level++) {
      const nextParents = new Map<string, Task>();
      const children = live
        .filter((t) => t.parent_task_id && parents.has(t.parent_task_id))
        .filter((t) => t.status !== "cancelled")
        .sort(compareTaskOrder);
      for (const child of children) {
        const parent = parents.get(child.parent_task_id!)!;
        const copy: Task = {
          ...child,
          id: newId(),
          status: fresh(child.status),
          parent_task_id: parent.id,
          scheduled_date: shift(child.scheduled_date),
          deadline_date: shift(child.deadline_date),
          recurrence_rule: null,
          calendar_event_id: null,
          focus_override: null,
          completed_at: null,
          created_at: nowISO(),
          updated_at: nowISO(),
          repeated_from: null,
        };
        copy.sort_order = this.newRowKey(copy) + added.length;
        added.push(copy);
        nextParents.set(child.id, copy);
      }
      parents = nextParents;
    }

    const state = getDemoState();
    const links = state.taskLocations.filter((l) => l.task_id === done.id);
    if (links.length > 0) {
      setDemoState({
        taskLocations: [
          ...state.taskLocations,
          ...links.map((l) => ({ ...l, task_id: occurrence.id })),
        ],
      });
    }
    return added;
  }

  /**
   * Mirrors `TasksApi.withdrawOccurrences`: `rows` with the open occurrences
   * created from `id`, and their subtasks, soft-deleted.
   */
  private withdrawOccurrences(rows: Task[], id: string): Task[] {
    const doomed = new Set(
      rows
        .filter((t) => !t.deleted_at && t.repeated_from === id && isOpen(t))
        .map((t) => t.id)
    );
    if (doomed.size === 0) return rows;
    let grew = true;
    while (grew) {
      grew = false;
      for (const t of rows) {
        if (!t.deleted_at && t.parent_task_id && doomed.has(t.parent_task_id) && !doomed.has(t.id)) {
          doomed.add(t.id);
          grew = true;
        }
      }
    }
    const deletedAt = nowISO();
    return rows.map((t) => (doomed.has(t.id) ? { ...t, deleted_at: deletedAt } : t));
  }

  async list(filters?: TaskFilterInput) {
    let rows = [...this.tasks];
    if (filters?.status) rows = rows.filter((t) => t.status === filters.status);
    if (filters?.project_id)
      rows = rows.filter((t) => t.project_id === filters.project_id);
    if (filters?.priority)
      rows = rows.filter((t) => t.priority === filters.priority);
    if (filters?.scheduled_before)
      rows = rows.filter(
        (t) => !!t.scheduled_date && t.scheduled_date <= filters.scheduled_before!
      );
    if (filters?.scheduled_after)
      rows = rows.filter(
        (t) => !!t.scheduled_date && t.scheduled_date >= filters.scheduled_after!
      );
    if (filters?.deadline_before)
      rows = rows.filter(
        (t) => !!t.deadline_date && t.deadline_date <= filters.deadline_before!
      );
    if (filters?.deadline_after)
      rows = rows.filter(
        (t) => !!t.deadline_date && t.deadline_date >= filters.deadline_after!
      );
    if (filters?.tags?.length)
      rows = rows.filter((t) => t.tags.some((tag) => filters.tags!.includes(tag)));
    if (filters?.search_query) {
      const q = filters.search_query.toLowerCase();
      rows = rows.filter((t) => t.title.toLowerCase().includes(q));
    }
    rows.sort(bySortOrder);
    const offset = filters?.offset ?? 0;
    return ok(rows.slice(offset, offset + (filters?.limit ?? 50)));
  }

  /** Mirrors `TasksApi.listOpen`: the dated and pinned rows, then the rest. */
  async listOpen(opts: {
    datedThrough: string;
    completedSince?: string;
    inbox?: boolean;
    limit?: number;
  }) {
    const open = this.tasks.filter(isOpen);
    const dated = open.filter(
      (t) =>
        t.focus_override === "include" ||
        t.status === "in_progress" ||
        !!t.deadline_time ||
        (t.duration_minutes != null &&
          t.duration_minutes <= QUICK_WIN_PARTIAL_MAX_MINUTES) ||
        (!!opts.inbox && t.status === "inbox") ||
        datesOf(t).some((d) => d <= opts.datedThrough)
    );
    const rest = [...open].sort(byPriorityThenSort).slice(0, opts.limit ?? 500);
    const done = opts.completedSince
      ? this.tasks.filter(
          (t) =>
            t.status === "done" &&
            !!t.completed_at &&
            t.completed_at >= opts.completedSince!
        )
      : [];
    const byId = new Map<string, Task>();
    for (const t of [...dated, ...rest, ...done]) byId.set(t.id, t);
    return ok([...byId.values()].sort(bySortOrder));
  }

  async listTags() {
    return ok(summarizeTags(this.tasks));
  }

  /**
   * The sandbox's seed is a couple of dozen tasks written to look like a real
   * week, not a habit built up over months, so this is honestly answerable and
   * honestly thin: `suggestFacets` will find almost nothing above its evidence
   * thresholds and the chips will simply stay empty. That is the correct demo
   * of the feature — a first-week user sees the same thing.
   */
  async suggestionHistory(opts?: { limit?: number }) {
    return ok(
      this.tasks
        .slice(0, opts?.limit ?? 800)
        .map((t) => ({
          title: t.title,
          project_id: t.project_id,
          duration_minutes: t.duration_minutes,
          priority: t.priority,
          scheduled_date: t.scheduled_date,
          created_at: t.created_at,
        }))
    );
  }

  async listByTag(tag: string, opts?: { limit?: number }) {
    return this.list({ tags: [tag], limit: opts?.limit ?? 500, offset: 0 });
  }

  async getById(id: string) {
    return ok(this.tasks.find((t) => t.id === id) ?? null);
  }

  async listDescendants(ids: string[]) {
    const found = new Map<string, Task>();
    let frontier = new Set(ids);
    while (frontier.size > 0) {
      const rows = this.liveTasks.filter(
        (t) =>
          t.parent_task_id && frontier.has(t.parent_task_id) && !found.has(t.id)
      );
      for (const row of rows) found.set(row.id, row);
      frontier = new Set(rows.map((t) => t.id));
    }
    return ok([...found.values()]);
  }

  async create(input: CreateTaskInput) {
    const parent = input.parent_task_id
      ? this.tasks.find((t) => t.id === input.parent_task_id)
      : undefined;
    const task: Task = {
      id: input.id ?? newId(),
      user_id: DEMO_USER_ID,
      title: input.title,
      description: input.description ?? null,
      status: input.status ?? "inbox",
      priority: input.priority ?? "p4",
      // Subtasks inherit their parent's project unless the caller chose one,
      // matching TasksApi.create.
      project_id:
        input.project_id !== undefined
          ? input.project_id ?? null
          : parent?.project_id ?? null,
      scheduled_date: input.scheduled_date ?? null,
      scheduled_time: input.scheduled_time ?? null,
      deadline_date: input.deadline_date ?? null,
      deadline_time: input.deadline_time ?? null,
      duration_minutes: input.duration_minutes ?? null,
      recurrence_rule: input.recurrence_rule ?? null,
      calendar_event_id: null,
      tags: input.tags ?? [],
      parent_task_id: input.parent_task_id ?? null,
      depth: parent ? ((parent.depth + 1) as Task["depth"]) : 0,
      // Set below, once the list flag is known.
      sort_order: 0,
      focus_override: null,
      created_at: nowISO(),
      updated_at: nowISO(),
      completed_at: null,
      is_list_item: false,
    };
    // Stands in for `task_sync_is_list_item`: the flag is derived from the
    // project, never passed in, on the way in and on every re-parent.
    task.is_list_item = this.derivedListFlag(task.project_id);
    task.sort_order = this.newRowKey(task);
    // `allTasks`, not `tasks`: `write` replaces the whole array, so building
    // it from a *filtered* getter destroys everything the filter hid. That was
    // already quietly true of deleted rows — creating a task made the previous
    // delete un-undoable — and became true of every shopping-list item the
    // moment `tasks` learned to exclude them.
    this.write([...this.allTasks, task]);
    return ok(task);
  }

  async update(id: string, input: UpdateTaskInput) {
    // liveTasks, not tasks: a write by id reaches both kinds. Mirrors the real
    // API using base() rather than read() here — ticking milk off a list is an
    // update by id, and looking it up through the task-universe filter would
    // come back "Task not found".
    const prior = this.liveTasks.find((t) => t.id === id);
    if (!prior) return { data: null, error: new Error("Task not found") };
    const becomingDone = input.status === "done" && prior.status !== "done";
    const leavingDone =
      input.status !== undefined &&
      input.status !== "done" &&
      prior.status === "done";
    // Re-parenting inherits the new parent's project, and a project change
    // carries the subtree with it — both mirroring TasksApi.update.
    const reparent =
      input.parent_task_id && input.parent_task_id !== prior.parent_task_id
        ? this.tasks.find((t) => t.id === input.parent_task_id)
        : undefined;
    const inherited =
      reparent && input.project_id === undefined && reparent.project_id
        ? { project_id: reparent.project_id }
        : {};
    const updated: Task = {
      ...prior,
      ...input,
      ...inherited,
      updated_at: nowISO(),
      ...(becomingDone ? { completed_at: nowISO() } : {}),
      ...(leavingDone ? { completed_at: null } : {}),
    };
    // Re-derive on every write, as the BEFORE trigger does: moving a task into
    // a list makes it an item, and moving it out makes it a task again.
    updated.is_list_item = this.derivedListFlag(updated.project_id);
    const moved = new Set<string>();
    if (updated.project_id !== prior.project_id) {
      let grew = true;
      moved.add(id);
      while (grew) {
        grew = false;
        for (const t of this.tasks) {
          if (t.parent_task_id && moved.has(t.parent_task_id) && !moved.has(t.id)) {
            moved.add(t.id);
            grew = true;
          }
        }
      }
      moved.delete(id);
    }
    // allTasks — see create: a write built from a filtered getter destroys
    // whatever the filter hid.
    let next = this.allTasks.map((t) =>
      t.id === id
        ? updated
        : moved.has(t.id)
          ? { ...t, project_id: updated.project_id, updated_at: nowISO() }
          : t
    );
    // Repeating tasks, mirroring `TasksApi.update`: completing one adds its
    // next occurrence, and reopening it takes that occurrence back.
    let nextOccurrence: Task | null | undefined;
    if (becomingDone && updated.recurrence_rule && !updated.is_list_item) {
      const existing = next.find(
        (t) => !t.deleted_at && t.repeated_from === id && isOpen(t)
      );
      const added = this.nextOccurrenceRows(updated, prior.status, next);
      next = [...next, ...added];
      nextOccurrence = existing ?? added[0] ?? null;
    }
    if (leavingDone) next = this.withdrawOccurrences(next, id);
    if (becomingDone || leavingDone) this.writeCompletion(next);
    else this.write(next);
    /*
      Records the buy, mirroring the same branch in `TasksApi.update`. The
      sandbox needs its own copy because its writes never reach the real API. A
      rule enforced only there would leave the demo drawer frozen at whatever
      the seed installed, on the one surface built for trying the feature out.
    */
    const list = updated.project_id
      ? getDemoState().projects.find((p) => p.id === updated.project_id)
      : undefined;
    // A checklist has no pantry: the same gate `TasksApi.update` applies.
    if (
      becomingDone &&
      updated.is_list_item &&
      updated.project_id &&
      list?.is_shopping !== false
    ) {
      void demoPantry.record(
        updated.project_id,
        updated.title,
        storeHints(updated)
      );
    }
    return nextOccurrence === undefined
      ? ok(updated)
      : { ...ok(updated), next: nextOccurrence };
  }

  async complete(id: string) {
    return this.update(id, { status: "done" });
  }

  async reopen(id: string, restoreStatus?: TaskStatus) {
    // liveTasks — see update. Un-ticking an item is a write by id.
    const prior = this.liveTasks.find((t) => t.id === id);
    if (!prior) return { data: null, error: new Error("Task not found") };
    const updated: Task = {
      ...prior,
      status:
        restoreStatus && restoreStatus !== "done" ? restoreStatus : "not_started",
      completed_at: null,
      updated_at: nowISO(),
    };
    // Reopening leaves a Completed list the same way completing leaves an open
    // one, so it gets the same quiet.
    // allTasks — see create.
    this.writeCompletion(
      this.withdrawOccurrences(
        this.allTasks.map((t) => (t.id === id ? updated : t)),
        id
      )
    );
    return ok(updated);
  }

  async delete(id: string) {
    // Children go with the parent, as the FK cascade does — but nothing is
    // destroyed, exactly as in the real API: the rows are stamped and hidden so
    // undo can hand back the same tasks rather than copies of them.
    const doomed = new Set([id]);
    let grew = true;
    while (grew) {
      grew = false;
      // liveTasks: a delete reaches the whole subtree whatever it is made of.
      for (const t of this.liveTasks) {
        if (t.parent_task_id && doomed.has(t.parent_task_id) && !doomed.has(t.id)) {
          doomed.add(t.id);
          grew = true;
        }
      }
    }
    const deletedAt = nowISO();
    this.writeAnimated(
      this.allTasks.map((t) =>
        doomed.has(t.id) ? { ...t, deleted_at: deletedAt } : t
      ),
      TASK_DELETE_EXIT_MS
    );
    return { ids: [...doomed], error: null };
  }

  async restore(ids: string[]) {
    const back = new Set(ids);
    this.write(
      this.allTasks.map((t) =>
        back.has(t.id) ? { ...t, deleted_at: null } : t
      )
    );
    return { error: null };
  }

  /**
   * The sandbox never purges.
   *
   * Its store is a per-tab array that dies with the tab, so there is nothing to
   * reclaim and no bucket to clean up — but the method has to exist, because
   * `api.test.ts` sweeps both prototypes and the sweeps that call this run on
   * the demo routes too.
   */
  async purgeDeleted() {
    return { purged: 0, error: null };
  }

  async bulkUpdate(
    updates: Array<{ id: string; input: UpdateTaskInput }>
  ): Promise<BulkUpdateResult> {
    const data: Task[] = [];
    const failedIds: string[] = [];
    for (const { id, input } of updates) {
      const { data: row } = await this.update(id, input);
      if (row) data.push(row);
      else failedIds.push(id);
    }
    return { data, error: null, failedIds };
  }

  async listCompleted(opts?: { limit?: number; before?: string }) {
    const rows = this.tasks
      .filter((t) => t.status === "done" && !!t.completed_at)
      .filter((t) => (opts?.before ? t.completed_at! < opts.before : true))
      .sort((a, b) => b.completed_at!.localeCompare(a.completed_at!));
    return ok(rows.slice(0, opts?.limit ?? 200));
  }

  async listSubtasks(parentId: string) {
    return ok(
      this.tasks
        .filter((t) => t.parent_task_id === parentId)
        .sort(bySortOrder)
    );
  }

  // ── Shopping lists ─────────────────────────────────
  // The only reads here that look at `itemRows`.

  async listItems(listId: string) {
    return this.listItemsIn([listId]);
  }

  async listItemsIn(listIds: string[]) {
    const wanted = new Set(listIds);
    return ok(
      this.itemRows
        .filter((t) => t.project_id !== null && wanted.has(t.project_id))
        .sort(bySortOrder)
    );
  }

  async listCounts() {
    const counts = new Map<string, { open: number; got: number }>();
    for (const t of this.itemRows) {
      if (!t.project_id) continue;
      const entry = counts.get(t.project_id) ?? { open: 0, got: 0 };
      if (isOpen(t)) entry.open += 1;
      else entry.got += 1;
      counts.set(t.project_id, entry);
    }
    return { data: counts, error: null };
  }

  async clearGot(listId: string) {
    return this.clearGotIn([listId]);
  }

  async clearGotIn(listIds: string[]) {
    const wanted = new Set(listIds);
    const ids = this.itemRows
      .filter((t) => t.project_id !== null && wanted.has(t.project_id) && !isOpen(t))
      .map((t) => t.id);
    if (ids.length === 0) return { data: [], error: null };
    const doomed = new Set(ids);
    const deletedAt = nowISO();
    this.writeAnimated(
      this.allTasks.map((t) =>
        doomed.has(t.id) ? { ...t, deleted_at: deletedAt } : t
      ),
      TASK_DELETE_EXIT_MS
    );
    return { data: ids, error: null };
  }

  async listUndated() {
    return ok(
      this.tasks
        .filter((t) => isOpen(t) && !t.scheduled_date && !t.deadline_date)
        .sort(bySortOrder)
    );
  }

  async listOverdue() {
    return this.getOverdue(todayLocalISO());
  }

  async getOverdue(todayISO: string) {
    return ok(
      this.tasks
        .filter((t) => isOpen(t) && datesOf(t).some((d) => d < todayISO))
        .sort(byPriorityThenSort)
    );
  }

  async search(query: string) {
    const q = query.toLowerCase();
    const hits = this.tasks
      .filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          (t.description ?? "").toLowerCase().includes(q)
      )
      .slice(0, 20);
    // Near-misses come from a database function the sandbox does not have.
    return { ...ok(hits), nearMissIds: [] };
  }

  async getInbox() {
    return this.list({ status: "inbox" } as TaskFilterInput);
  }

  async getToday() {
    const today = todayLocalISO();
    return ok(
      this.tasks
        .filter((t) => isOpen(t) && datesOf(t).some((d) => d <= today))
        .sort(byPriorityThenSort)
    );
  }

  async getUpcoming(days = 30) {
    return this.getDatedBetween(addDaysLocalISO(-1), addDaysLocalISO(days));
  }

  /**
   * Status↔schedule auto-sync is a `user_preferences` feature, and the sandbox
   * has no preferences row — which is exactly the "both halves off" state the
   * real API defaults to, so these are the real no-op answers rather than
   * stubs. They exist at all because `api.test.ts` requires the double to
   * cover every method on `TasksApi`: `StatusSyncRunner` reaches for
   * `syncScheduledToStatus` through `getClientTasksApi()`, and the day
   * anything in the demo tree mounts it, a missing method here is a runtime
   * crash no type-checker would have caught.
   */
  invalidateStatusSyncCache(): void {}

  async syncScheduledToStatus() {
    return { updated: 0, error: null };
  }

  async getDatedBetween(startISO: string, endISO: string) {
    return ok(
      this.tasks
        .filter(
          (t) => isOpen(t) && datesOf(t).some((d) => d >= startISO && d <= endISO)
        )
        .sort(byPriorityThenSort)
    );
  }
}

class DemoProjectsApiImpl {
  private get projects(): Project[] {
    return getDemoState().projects;
  }

  async list() {
    return ok([...this.projects].sort((a, b) => a.sort_order - b.sort_order));
  }

  async listByKind() {
    const { data } = await this.list();
    return { ...splitProjects(data), error: null };
  }

  async getById(id: string) {
    return ok(this.projects.find((p) => p.id === id) ?? null);
  }

  async create(input: CreateProjectInput) {
    const project: Project = {
      id: newId(),
      user_id: DEMO_USER_ID,
      name: input.name,
      color: input.color ?? "#6366f1",
      icon: input.icon ?? null,
      parent_project_id: input.parent_project_id ?? null,
      sort_order: Math.max(0, ...this.projects.map((p) => p.sort_order)) + 1000,
      kind: input.kind ?? "tasks",
      // The column default.
      is_shopping: input.is_shopping ?? true,
      created_at: nowISO(),
      updated_at: nowISO(),
    };
    setDemoState({ projects: [...this.projects, project] });
    return ok(project);
  }

  async update(id: string, input: UpdateProjectInput) {
    const prior = this.projects.find((p) => p.id === id);
    if (!prior) return { data: null, error: new Error("Project not found") };
    const updated: Project = { ...prior, ...input, updated_at: nowISO() };
    const kindChanged = isListProject(updated) !== isListProject(prior);
    setDemoState({
      projects: this.projects.map((p) => (p.id === id ? updated : p)),
      // `project_cascade_kind`: converting a project to a list re-flags
      // everything in it, and back again. Only written when the kind actually
      // moved, so an ordinary rename doesn't rewrite every task.
      ...(kindChanged
        ? {
            tasks: getDemoState().tasks.map((t) =>
              t.project_id === id
                ? { ...t, is_list_item: isListProject(updated) }
                : t
            ),
          }
        : {}),
    });
    return ok(updated);
  }

  async reorder(orderedIds: string[]) {
    const rank = new Map(orderedIds.map((id, i) => [id, i * 1000]));
    setDemoState({
      projects: this.projects.map((p) =>
        rank.has(p.id) ? { ...p, sort_order: rank.get(p.id)! } : p
      ),
    });
    return { error: null };
  }

  async delete(id: string) {
    const state = getDemoState();
    setDemoState({
      projects: state.projects.filter((p) => p.id !== id),
      // The FK is ON DELETE SET NULL — the tasks survive, unfiled.
      tasks: state.tasks.map((t) =>
        t.project_id === id ? { ...t, project_id: null } : t
      ),
    });
    return { error: null };
  }

  async listWithCounts() {
    const { tasks } = getDemoState();
    const { data: projects } = await this.list();
    return ok(
      projects.map((p) => {
        const mine = tasks.filter((t) => t.project_id === p.id);
        return {
          ...p,
          task_count: mine.length,
          open_count: mine.filter(isOpen).length,
        };
      })
    );
  }
}

/**
 * Display preferences in the sandbox stay where `useDisplayConfig` already
 * caches them — localStorage. The DB tier just reports "nothing stored", which
 * is a state the real hook handles (an account that has never set a preference).
 */
class DemoUserPrefsApiImpl {
  async getDisplayPrefs() {
    return ok({} as Record<string, DisplayConfig>);
  }
  async setDisplayPref() {
    return { error: null };
  }
  async get() {
    return ok(null);
  }
}

/**
 * The sandbox has no Storage bucket and no session to sign a URL with, so it
 * reports an empty attachment set — a state the real section already renders
 * (a task nobody has attached anything to). Uploads are refused rather than
 * faked: a file that appeared and then vanished on reload would read as a bug.
 */
class DemoAttachmentsApiImpl {
  async list() {
    return ok([] as TaskAttachment[]);
  }
  async signedUrls() {
    return ok(new Map<string, string>());
  }
  async fetchText() {
    return ok(null);
  }
  async downloadUrl() {
    return ok(null);
  }
  async upload() {
    return {
      data: null,
      error: new Error("Attachments are read-only in the demo."),
    };
  }
  async remove() {
    return { error: null };
  }
  async removeForTasks() {
    return { error: null };
  }
}

/**
 * Locations, unlike attachments, are fully live in the sandbox.
 *
 * The reason is what each one needs from outside. An attachment is bytes in a
 * Storage bucket the demo has no session for, so the only accurate stand-in is
 * an empty set. A location is four numbers and a name — the sandbox can hold them
 * as easily as it holds a task — and place search talks to a keyless public
 * geocoder that doesn't know or care who is asking. So attaching a reminder to
 * "Sainsbury's" in the demo does the whole thing, and the only half that can't
 * follow is the one no browser has: the phone's geofence.
 */
class DemoLocationsApiImpl {
  private get locations(): Location[] {
    return getDemoState().locations;
  }

  private get links() {
    return getDemoState().taskLocations;
  }

  /** The place a link points at, or null if the row has gone. */
  private place(id: string): Location | null {
    return this.locations.find((l) => l.id === id) ?? null;
  }

  async list() {
    return ok(
      this.locations
        .filter((l) => l.is_saved)
        .sort((a, b) => a.name.localeCompare(b.name))
    );
  }

  async listAll() {
    return ok(
      [...this.locations].sort((a, b) => a.name.localeCompare(b.name))
    );
  }

  async create(input: CreateLocationInput) {
    const now = nowISO();
    const location: Location = {
      id: newId(),
      user_id: DEMO_USER_ID,
      name: input.name,
      latitude: input.latitude,
      longitude: input.longitude,
      radius_meters: input.radius_meters ?? 100,
      address: input.address ?? null,
      is_saved: input.is_saved ?? true,
      created_at: now,
      updated_at: now,
    };
    setDemoState({ locations: [...this.locations, location] });
    return ok(location);
  }

  async update(id: string, patch: Partial<CreateLocationInput>) {
    const existing = this.place(id);
    if (!existing) return { data: null, error: new Error("No such place") };
    const next: Location = { ...existing, ...patch, updated_at: nowISO() };
    setDemoState({
      locations: this.locations.map((l) => (l.id === id ? next : l)),
    });
    return ok(next);
  }

  async remove(id: string) {
    // Stands in for the `task_locations` foreign key cascade — a place that is
    // gone takes its reminders with it, or the editor would list a link whose
    // place no longer resolves.
    setDemoState({
      locations: this.locations.filter((l) => l.id !== id),
      taskLocations: this.links.filter((l) => l.location_id !== id),
    });
    return { error: null };
  }

  async linkTask(taskId: string, locationId: string, triggerType: TriggerType) {
    const exists = this.links.some(
      (l) =>
        l.task_id === taskId &&
        l.location_id === locationId &&
        l.trigger_type === triggerType
    );
    // Idempotent, like the real one: the three columns are the primary key.
    if (exists) return { error: null };
    setDemoState({
      taskLocations: [
        ...this.links,
        { task_id: taskId, location_id: locationId, trigger_type: triggerType },
      ],
    });
    return { error: null };
  }

  async unlinkTask(
    taskId: string,
    locationId: string,
    triggerType: TriggerType
  ) {
    const remaining = this.links.filter(
      (l) =>
        !(
          l.task_id === taskId &&
          l.location_id === locationId &&
          l.trigger_type === triggerType
        )
    );
    // Stands in for `prune_one_off_location`: a place nobody saved exists only
    // to carry its reminders, so it goes when the last one does. Without this
    // the demo's Saved places screen would slowly fill with pins from tasks
    // the visitor already detached.
    const orphaned =
      !remaining.some((l) => l.location_id === locationId) &&
      this.place(locationId)?.is_saved === false;

    setDemoState({
      taskLocations: remaining,
      ...(orphaned
        ? { locations: this.locations.filter((l) => l.id !== locationId) }
        : {}),
    });
    return { error: null };
  }

  async getTaskLocations(taskId: string) {
    return ok(
      this.links.flatMap((l): TaskLocationLink[] => {
        if (l.task_id !== taskId) return [];
        const location = this.place(l.location_id);
        return location ? [{ location, trigger_type: l.trigger_type }] : [];
      })
    );
  }

  async listTaskLinks() {
    return ok(
      this.links.flatMap((l): TaskLocationLinkRow[] => {
        const location = this.place(l.location_id);
        return location
          ? [{ task_id: l.task_id, location, trigger_type: l.trigger_type }]
          : [];
      })
    );
  }

  async save(id: string, name?: string) {
    return this.update(id, { is_saved: true, ...(name ? { name } : {}) });
  }

  async listWithPendingTasks() {
    const openIds = new Set(
      getDemoState()
        .tasks.filter((t) => !t.deleted_at && isOpen(t))
        .map((t) => t.id)
    );

    const byLocation = new Map<
      string,
      { triggers: Set<TriggerType>; count: number }
    >();
    for (const link of this.links) {
      if (!openIds.has(link.task_id)) continue;
      const entry = byLocation.get(link.location_id) ?? {
        triggers: new Set<TriggerType>(),
        count: 0,
      };
      entry.triggers.add(link.trigger_type);
      entry.count += 1;
      byLocation.set(link.location_id, entry);
    }

    const result: LocationWithPending[] = [];
    for (const location of this.locations) {
      const entry = byLocation.get(location.id);
      if (!entry) continue;
      result.push({
        location,
        triggers: [...entry.triggers],
        pendingCount: entry.count,
      });
    }
    return ok(result);
  }
}

const demoTasks = new DemoTasksApiImpl();
const demoAttachments = new DemoAttachmentsApiImpl();
/**
 * The sandbox's aisle memory.
 *
 * A module-level Map rather than a slice of the demo store: it is per-tab
 * scratch, exactly like the store, but nothing renders *it* — the list reads
 * it through `groupByAisle` on every render anyway, so it needs no
 * subscription and gains nothing from being persisted.
 */
class DemoAisleTermsApiImpl {
  private terms = new Map<string, Aisle>();

  async load() {
    return { data: this.terms as AisleMemory, error: null };
  }

  async learn(title: string, aisle: Aisle) {
    const term = learnableTerm(title);
    if (term) this.terms.set(term, aisle);
    return { term, error: null };
  }

  async forget(title: string) {
    const term = learnableTerm(title);
    if (term) this.terms.delete(term);
    return { error: null };
  }
}

/**
 * The sandbox's pantry.
 *
 * Unlike the aisle memory beside it, this is seeded. An empty drawer shows
 * nothing useful: the feature is about what a list looks like after months of
 * shopping, and a first-time visitor has no history of their own.
 */
class DemoPantryApiImpl {
  private entries = new Map<string, Map<string, PantryEntry>>();

  private forList(listId: string): Map<string, PantryEntry> {
    let list = this.entries.get(listId);
    if (!list) {
      list = new Map();
      // Filled from the seed on first access rather than at module load. List
      // ids are only known once the seed has assigned them, and a visitor who
      // never opens Amazon should not pay for building its history.
      for (const entry of demoPantryFor(listId)) list.set(entry.term, entry);
      this.entries.set(listId, list);
    }
    return list;
  }

  /** Installs a starting history, as the seed does on first render. */
  preload(listId: string, entries: PantryEntry[]) {
    const list = this.forList(listId);
    for (const entry of entries) if (!list.has(entry.term)) list.set(entry.term, entry);
  }

  async load(listId: string) {
    return {
      data: [...this.forList(listId).values()].sort((a, b) =>
        b.last_bought_at.localeCompare(a.last_bought_at)
      ),
      error: null,
    };
  }

  async record(listId: string, title: string, stores: string[] = []) {
    const term = learnableTerm(title);
    if (!term) return { term: null, error: null };
    const list = this.forList(listId);
    const prev = list.get(term);
    const now = nowISO();
    if (!prev) {
      list.set(term, {
        term,
        title,
        last_bought_at: now,
        buy_count: 1,
        gaps: [],
        stores,
      });
      return { term, error: null };
    }
    // The same-day rule from `record_pantry_buy`: two ticks in one day count as
    // one shop. This is also what makes tick / untick / tick harmless.
    const gap = daysSince(prev.last_bought_at, new Date(now));
    list.set(term, {
      ...prev,
      title,
      // An item bought without naming a shop leaves the remembered ones alone,
      // matching `record_pantry_buy`: an unnamed buy says nothing about where.
      stores: stores.length > 0 ? stores : prev.stores,
      ...(gap === 0
        ? {}
        : {
            last_bought_at: now,
            buy_count: prev.buy_count + 1,
            gaps: [...prev.gaps, gap].slice(-10),
          }),
    });
    return { term, error: null };
  }

  async forget(listId: string, term: string) {
    this.forList(listId).delete(term);
    return { error: null };
  }
}

/**
 * The sandbox's days worked.
 *
 * A visitor has no history of their own, and a garden on its first day is a
 * patch of dirt with one seed. So the demo starts about two months in: a
 * history of days generated back from today, with the gaps a real person
 * leaves. Days on which the visitor finishes tasks in the demo are added on
 * top, the way the real trigger records them, so the garden reacts.
 */
export function demoHistoryDays(today: Date = new Date()): string[] {
  const out: string[] = [];
  for (let i = 70; i >= 1; i--) {
    if (i % 7 === 3 || i % 11 === 0) continue;
    out.push(addDaysLocalISO(-i, today));
  }
  return out;
}

class DemoGardenApiImpl {
  async days() {
    const worked = completionDays(getDemoState().tasks.filter((t) => !t.is_list_item && !t.deleted_at).map((t) => t.completed_at));
    return { data: [...new Set([...demoHistoryDays(), ...worked])].sort(), error: null };
  }
}

const demoLocations = new DemoLocationsApiImpl();
const demoProjects = new DemoProjectsApiImpl();
const demoAisleTerms = new DemoAisleTermsApiImpl();
const demoPantry = new DemoPantryApiImpl();
const demoGarden = new DemoGardenApiImpl();
const demoPrefs = new DemoUserPrefsApiImpl();

// Structural doubles, so the casts are the seam's one deliberate lie. They are
// asserted against the real classes in `api.test.ts`: every method a caller
// reaches for has to exist on both.
export const demoTasksApi = demoTasks as unknown as TasksApi;
export const demoAttachmentsApi = demoAttachments as unknown as AttachmentsApi;
export const demoLocationsApi = demoLocations as unknown as LocationsApi;
export const demoProjectsApi = demoProjects as unknown as ProjectsApi;
export const demoUserPrefsApi = demoPrefs as unknown as UserPrefsApi;
export const demoAisleTermsApi = demoAisleTerms as unknown as AisleTermsApi;
export const demoPantryApi = demoPantry as unknown as PantryApi;
export const demoGardenApi = demoGarden as unknown as GardenApi;
/** Lets the seed install a history, so a visitor arrives with one. */
export const preloadDemoPantry = (listId: string, entries: PantryEntry[]) =>
  demoPantry.preload(listId, entries);
