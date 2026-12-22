import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDaysLocalISO, todayLocalISO, TASK_DESCRIPTION_MAX_LENGTH } from "@do-done/shared";
import { admin, newUser, ok, removeUsers, uncalledMethods, type TestUser } from "./harness.js";

/**
 * The API classes as a signed-in user calls them, against the real schema.
 *
 * Every result goes through `ok()`, which throws on `error`. The classes
 * return `data: []` beside an error, so a test that looked only at `data`
 * could pass on a query the database had rejected.
 */

const today = todayLocalISO();
const tomorrow = addDaysLocalISO(1);

let user: TestUser;

beforeAll(async () => {
  user = await newUser();
  await ok(
    user.prefs.updateTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone)
  );
});
afterAll(removeUsers);

const titles = (rows: { title: string }[]) => rows.map((r) => r.title);

async function task(input: Parameters<TestUser["tasks"]["create"]>[0]) {
  const { data } = await ok(user.tasks.create(input));
  return data!;
}

describe("tasks", () => {
  it("creates into the inbox and reads back", async () => {
    const created = await task({ title: "Captured" });
    expect(created.status).toBe("inbox");
    expect((await ok(user.tasks.getById(created.id))).data?.title).toBe("Captured");
    expect(titles((await ok(user.tasks.getInbox())).data)).toContain("Captured");
  });

  it("puts each dated task in the reads that should show it, and no others", async () => {
    await task({ title: "Dated today", scheduled_date: today });
    await task({ title: "Dated tomorrow", scheduled_date: tomorrow });
    await task({ title: "Dated last week", scheduled_date: addDaysLocalISO(-7) });
    await task({ title: "Undated" });

    const inToday = titles((await ok(user.tasks.getToday())).data);
    expect(inToday).toContain("Dated today");
    expect(inToday).not.toContain("Dated tomorrow");

    expect(titles((await ok(user.tasks.getUpcoming())).data)).toContain("Dated tomorrow");
    expect(titles((await ok(user.tasks.getDatedBetween(tomorrow, tomorrow))).data)).toEqual([
      "Dated tomorrow",
    ]);

    for (const overdue of [
      (await ok(user.tasks.getOverdue(today))).data,
      (await ok(user.tasks.listOverdue())).data,
    ]) {
      expect(titles(overdue)).toContain("Dated last week");
      expect(titles(overdue)).not.toContain("Dated today");
    }

    const undated = titles((await ok(user.tasks.listUndated())).data);
    expect(undated).toContain("Undated");
    expect(undated).not.toContain("Dated today");

    const open = titles((await ok(user.tasks.listOpen({ datedThrough: today }))).data);
    expect(open).toEqual(expect.arrayContaining(["Dated today", "Dated last week"]));

    const { data: days } = await ok(user.busyness.getTasksRange(today, tomorrow));
    expect(days).toHaveLength(2);
  });

  it("finds a task by title, by filter and by tag", async () => {
    await task({ title: "Sharpen the secateurs", tags: ["shed"], priority: "p2" });
    // Two words, with the "the" between them missing: search once passed the
    // typed text straight to Postgres, which rejects a space as a syntax error.
    for (const query of ["secateurs", "sharpen secateurs"]) {
      expect(titles((await ok(user.tasks.search(query))).data)).toEqual([
        "Sharpen the secateurs",
      ]);
    }
    expect(titles((await ok(user.tasks.listByTag("shed"))).data)).toEqual([
      "Sharpen the secateurs",
    ]);
    expect((await ok(user.tasks.listTags())).data.map((t) => t.tag)).toContain("shed");
    const { data } = await ok(user.tasks.list({ priority: "p2", limit: 50, offset: 0 }));
    expect(titles(data)).toEqual(["Sharpen the secateurs"]);
    expect((await ok(user.tasks.suggestionHistory())).data.length).toBeGreaterThan(0);
  });

  it("saves notes at the longest length the app allows", async () => {
    const created = await task({ title: "Long notes" });
    const description = "x".repeat(TASK_DESCRIPTION_MAX_LENGTH);
    const { data } = await ok(user.tasks.update(created.id, { description }));
    expect(data?.description).toHaveLength(TASK_DESCRIPTION_MAX_LENGTH);
  });

  // #249: a select policy that hid deleted rows also rejected the UPDATE that
  // deletes them, so every delete in both apps came back 403.
  it("deletes a task with its subtasks, and undo brings back the same rows", async () => {
    const parent = await task({ title: "Parent" });
    const child = await task({ title: "Child", parent_task_id: parent.id });
    expect(titles((await ok(user.tasks.listSubtasks(parent.id))).data)).toEqual(["Child"]);

    const { ids } = await ok(user.tasks.delete(parent.id));
    expect(new Set(ids)).toEqual(new Set([parent.id, child.id]));
    expect((await user.tasks.getById(parent.id)).data).toBeNull();

    await ok(user.tasks.restore(ids));
    expect((await ok(user.tasks.getById(parent.id))).data?.id).toBe(parent.id);
    expect(titles((await ok(user.tasks.listSubtasks(parent.id))).data)).toEqual(["Child"]);
  });

  it("purges deleted tasks, but only past the retention window", async () => {
    const created = await task({ title: "Trash" });
    await ok(user.tasks.delete(created.id));
    const exists = async () =>
      (await admin.from("tasks").select("id").eq("id", created.id)).data!.length === 1;

    await ok(user.tasks.purgeDeleted());
    expect(await exists()).toBe(true);
    // A negative window puts the cutoff in the future, so nothing is too new.
    expect((await ok(user.tasks.purgeDeleted(-60_000))).purged).toBeGreaterThan(0);
    expect(await exists()).toBe(false);
  });

  it("refuses a fourth level of subtasks", async () => {
    const a = await task({ title: "L0" });
    const b = await task({ title: "L1", parent_task_id: a.id });
    const c = await task({ title: "L2", parent_task_id: b.id });
    const { error } = await user.tasks.create({ title: "L3", parent_task_id: c.id });
    expect(error).not.toBeNull();
  });

  it("completes and reopens, and records the day in the garden once", async () => {
    const one = await task({ title: "Done one" });
    const two = await task({ title: "Done two", status: "in_progress" });
    await ok(user.tasks.complete(one.id));
    await ok(user.tasks.complete(two.id));
    expect(titles((await ok(user.tasks.listCompleted())).data)).toEqual(
      expect.arrayContaining(["Done one", "Done two"])
    );
    expect((await ok(user.garden.days())).data).toEqual([today]);

    const { data } = await ok(user.tasks.reopen(two.id, "in_progress"));
    expect(data).toMatchObject({ status: "in_progress", completed_at: null });
    expect((await ok(user.garden.days())).data).toEqual([today]);
  });

  it("creates the next occurrence of a repeating task, and undo takes it back", async () => {
    const weekly = await task({
      title: "Water the plants",
      scheduled_date: today,
      recurrence_rule: "FREQ=WEEKLY",
    });
    const occurrences = async () =>
      (await user.client.from("tasks").select("*").eq("repeated_from", weekly.id).is("deleted_at", null))
        .data!;

    await ok(user.tasks.complete(weekly.id));
    expect(await occurrences()).toMatchObject([
      { title: "Water the plants", scheduled_date: addDaysLocalISO(7) },
    ]);
    await ok(user.tasks.reopen(weekly.id));
    expect(await occurrences()).toEqual([]);
  });

  it("keeps one order: new tasks first, drags stick, a sort can be adopted", async () => {
    const project = (await ok(user.projects.create({ name: "Order", color: "#6366f1" }))).data!;
    const a = await task({ title: "a", project_id: project.id });
    const b = await task({ title: "b", project_id: project.id });
    const c = await task({ title: "c", project_id: project.id });
    const order = async () =>
      titles(
        (await ok(user.tasks.list({ project_id: project.id, limit: 50, offset: 0 }))).data
      ).join("");

    expect(await order()).toBe("cba");
    await ok(user.tasks.place(c.id, { after: a.id, before: null }));
    expect(await order()).toBe("bac");
    await ok(user.tasks.adoptOrder([a.id, b.id, c.id]));
    expect(await order()).toBe("abc");
  });

  it("writes every task in a large bulk update", async () => {
    const made = await Promise.all(
      Array.from({ length: 25 }, (_, i) => task({ title: `Bulk ${i}` }))
    );
    const { data, failedIds } = await ok(
      user.tasks.bulkUpdate(made.map((t) => ({ id: t.id, input: { scheduled_date: tomorrow } })))
    );
    expect(failedIds).toEqual([]);
    expect(data).toHaveLength(25);
  });

  it("promotes a task whose day has come, once, and leaves a manual status alone", async () => {
    await ok(
      user.prefs.updateStatusSync({
        status_sync_promote: true,
        status_sync_status: "next",
        status_sync_horizon_kind: "days",
        status_sync_horizon_days: 1,
      })
    );
    user.tasks.invalidateStatusSyncCache();
    try {
      const created = await task({ title: "Sync me", status: "not_started" });
      const moved = await ok(user.tasks.update(created.id, { scheduled_date: today }));
      expect(moved.data?.status).toBe("next");

      await ok(user.tasks.syncScheduledToStatus());
      await ok(user.tasks.update(created.id, { status: "not_started" }));
      await ok(user.tasks.syncScheduledToStatus());
      expect((await ok(user.tasks.getById(created.id))).data?.status).toBe("not_started");
    } finally {
      await ok(user.prefs.updateStatusSync({ status_sync_promote: false }));
      user.tasks.invalidateStatusSyncCache();
    }
  });
});

describe("projects and lists", () => {
  it("creates, edits, reorders and counts projects", async () => {
    const { data: home } = await ok(user.projects.create({ name: "Home", color: "#22c55e" }));
    const { data: work } = await ok(user.projects.create({ name: "Work", color: "#ef4444" }));
    await task({ title: "In Home", project_id: home!.id });

    await ok(user.projects.update(home!.id, { icon: "ph:house:fill" }));
    expect((await ok(user.projects.getById(home!.id))).data?.icon).toBe("ph:house:fill");

    await ok(user.projects.reorder([work!.id, home!.id]));
    const names = (await ok(user.projects.list())).data.map((p) => p.name);
    expect(names.indexOf("Work")).toBeLessThan(names.indexOf("Home"));

    const counts = (await ok(user.projects.listWithCounts())).data as unknown as Array<
      Record<string, unknown>
    >;
    expect(counts.some((p) => p.id === home!.id)).toBe(true);
  });

  it("unfiles a deleted project's tasks instead of deleting them", async () => {
    const { data: project } = await ok(user.projects.create({ name: "Gone", color: "#6366f1" }));
    const kept = await task({ title: "Survivor", project_id: project!.id });
    await ok(user.projects.delete(project!.id));
    expect((await ok(user.tasks.getById(kept.id))).data?.project_id).toBeNull();
  });

  it("moves subtasks when their parent changes project", async () => {
    const { data: project } = await ok(user.projects.create({ name: "Dest", color: "#6366f1" }));
    const parent = await task({ title: "Mover" });
    const child = await task({ title: "Follower", parent_task_id: parent.id });
    await ok(user.tasks.update(parent.id, { project_id: project!.id }));
    expect((await ok(user.tasks.getById(child.id))).data?.project_id).toBe(project!.id);
  });

  it("reads every subtask under a task, so undoing a move can put each one back", async () => {
    const project = async (name: string) =>
      (await ok(user.projects.create({ name, color: "#6366f1" }))).data!.id;
    const [from, own, to] = [await project("From"), await project("Own"), await project("To")];
    const parent = await task({ title: "Parent", project_id: from });
    const child = await task({ title: "Filed elsewhere", parent_task_id: parent.id, project_id: own });
    const grandchild = await task({ title: "Below it", parent_task_id: child.id });

    // The middle one is passed in too, as when both are selected. No repeats.
    const { data: before } = await ok(user.tasks.listDescendants([parent.id, child.id]));
    expect(before.map((t) => [t.id, t.project_id])).toEqual([
      [child.id, own],
      [grandchild.id, own],
    ]);

    const projectOf = async (id: string) =>
      (await ok(user.tasks.getById(id))).data?.project_id;
    await ok(user.tasks.update(parent.id, { project_id: to }));
    expect(await projectOf(grandchild.id)).toBe(to);
    // The order the undo writes in: the parent, then the subtask it dragged along.
    await ok(user.tasks.update(parent.id, { project_id: from }));
    await ok(user.tasks.update(child.id, { project_id: own }));
    expect([await projectOf(child.id), await projectOf(grandchild.id)]).toEqual([own, own]);
  });

  it("keeps list items out of every task view, and remembers what was bought", async () => {
    const { data: list } = await ok(
      user.projects.create({ name: "Groceries", color: "#22c55e", kind: "list" })
    );
    const milk = await task({
      title: "Milk",
      project_id: list!.id,
      scheduled_date: today,
      tags: ["at:Target"],
    });
    expect(milk.is_list_item).toBe(true);
    expect((await ok(user.projects.listByKind())).error).toBeNull();

    for (const rows of [
      (await ok(user.tasks.getToday())).data,
      (await ok(user.tasks.getInbox())).data,
      (await ok(user.tasks.list())).data,
      (await ok(user.tasks.search("Milk"))).data,
    ]) {
      expect(titles(rows)).not.toContain("Milk");
    }
    expect(titles((await ok(user.tasks.listItems(list!.id))).data)).toEqual(["Milk"]);
    expect(titles((await ok(user.tasks.listItemsIn([list!.id]))).data)).toEqual(["Milk"]);
    expect((await ok(user.tasks.listCounts())).data.size).toBeGreaterThan(0);

    await ok(user.tasks.complete(milk.id));
    // The pantry write is not awaited by the tick, so wait for it to land.
    await expect
      .poll(async () => (await ok(user.pantry.load(list!.id))).data.length)
      .toBe(1);
    const [entry] = (await ok(user.pantry.load(list!.id))).data;
    expect(entry).toMatchObject({ term: "milk", stores: ["Target"] });

    const { data: cleared } = await ok(user.tasks.clearGot(list!.id));
    expect(cleared).toEqual([milk.id]);
    await ok(user.tasks.restore(cleared));
    expect((await ok(user.tasks.clearGotIn([list!.id]))).data).toEqual([milk.id]);

    await ok(user.pantry.record(list!.id, "Eggs", ["Costco"]));
    await ok(user.pantry.forget(list!.id, "eggs"));
    expect((await ok(user.pantry.load(list!.id))).data).toHaveLength(1);
  });

  it("re-flags a project's tasks when it becomes a list", async () => {
    const { data: project } = await ok(user.projects.create({ name: "Convert", color: "#6366f1" }));
    const item = await task({ title: "Tent pegs", project_id: project!.id });
    await ok(user.projects.update(project!.id, { kind: "list" }));
    expect((await ok(user.tasks.getById(item.id))).data?.is_list_item).toBe(true);
  });

  it("learns and forgets an aisle", async () => {
    await ok(user.aisles.learn("Oat milk", "frozen"));
    expect((await ok(user.aisles.load())).data.get("oat milk")).toBe("frozen");
    await ok(user.aisles.forget("Oat milk"));
    expect((await ok(user.aisles.load())).data.size).toBe(0);
  });
});

describe("places", () => {
  it("saves, links and removes a place, and prunes a one-off with its last link", async () => {
    const at = { latitude: 37.77, longitude: -122.41, radius_meters: 200 };
    const { data: office } = await ok(user.locations.create({ name: "Office", ...at }));
    const { data: shop } = await ok(
      user.locations.create({ name: "Shop", ...at, is_saved: false })
    );
    const errand = await task({ title: "Post the letter" });

    expect((await ok(user.locations.list())).data.map((l) => l.name)).toEqual(["Office"]);
    expect((await ok(user.locations.listAll())).data).toHaveLength(2);

    await ok(user.locations.update(office!.id, { radius_meters: 300 }));
    await ok(user.locations.linkTask(errand.id, office!.id, "exit"));
    await ok(user.locations.linkTask(errand.id, shop!.id, "enter"));
    expect((await ok(user.locations.getTaskLocations(errand.id))).data).toHaveLength(2);
    expect((await ok(user.locations.listTaskLinks())).error).toBeNull();
    expect((await ok(user.locations.listWithPendingTasks())).data).toHaveLength(2);

    await ok(user.locations.unlinkTask(errand.id, shop!.id, "enter"));
    expect((await ok(user.locations.listAll())).data.map((l) => l.name)).toEqual(["Office"]);

    const { data: gym } = await ok(
      user.locations.create({ name: "Gym", ...at, is_saved: false })
    );
    expect((await ok(user.locations.save(gym!.id))).data?.is_saved).toBe(true);
    await ok(user.locations.remove(gym!.id));
    await ok(user.locations.remove(office!.id));
    expect((await ok(user.locations.getTaskLocations(errand.id))).data).toEqual([]);
  });
});

describe("attachments", () => {
  const bytes = new TextEncoder().encode("# Receipt");
  const file = { fileName: "receipt.md", mimeType: "text/markdown", size: bytes.length, body: bytes };

  it("stores a file, reads it back, and removes the bytes with the row", async () => {
    const owner = await task({ title: "Has a file" });
    const { data: saved } = await ok(user.attachments.upload(owner.id, file));
    expect((await ok(user.attachments.list(owner.id))).data).toHaveLength(1);
    expect((await ok(user.attachments.fetchText(saved!))).data).toBe("# Receipt");
    expect((await ok(user.attachments.signedUrls([saved!]))).data.size).toBe(1);
    expect((await ok(user.attachments.downloadUrl(saved!))).data).toContain("token=");

    await ok(user.attachments.remove(saved!));
    expect((await ok(user.attachments.list(owner.id))).data).toEqual([]);
    expect((await user.attachments.fetchText(saved!)).data).toBeNull();
  });

  it("clears the bytes for a set of tasks", async () => {
    const owner = await task({ title: "Purged with a file" });
    const { data: saved } = await ok(user.attachments.upload(owner.id, file));
    await ok(user.attachments.removeForTasks([owner.id]));
    expect((await user.attachments.fetchText(saved!)).data).toBeNull();
  });
});

describe("preferences", () => {
  it("saves each setting and reads it back", async () => {
    await ok(user.prefs.updateShowCalendarEvents(false));
    await ok(user.prefs.updateHiddenCalendars(["work@example.test"]));
    await ok(user.prefs.updateNotificationSettings({ notify_task_reminders: true }));
    const { data } = await ok(user.prefs.get());
    expect(data).toMatchObject({
      show_calendar_events: false,
      notify_task_reminders: true,
    });

    await ok(user.prefs.setDisplayPref("inbox", { group: "none" }));
    await ok(user.prefs.setDisplayPref("all", { group: "status" }));
    expect((await ok(user.prefs.getDisplayPrefs())).data).toMatchObject({
      inbox: { group: "none" },
      all: { group: "status" },
    });
  });
});

// Last on purpose: it reads what the tests above called.
it("runs every public API method against the real database", () => {
  expect(uncalledMethods()).toEqual([]);
});
