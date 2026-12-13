import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { admin, newUser, ok, removeUsers, type TestUser } from "./harness.js";

/**
 * One account must never see or change another's data.
 *
 * The table list comes from the database, so a new table is covered as soon as
 * its migration exists. A table with a `user_id` and no policy fails here.
 */

let alice: TestUser;
let mallory: TestUser;

beforeAll(async () => {
  [alice, mallory] = await Promise.all([newUser(), newUser()]);
});
afterAll(removeUsers);

it("has row-level security on every table", () => {
  const unprotected = inject("tables").filter((t) => !t.rls);
  expect(unprotected.map((t) => t.name)).toEqual([]);
});

it("returns nothing to a signed-in user from a table they have no rows in", async () => {
  // Seed as many of Alice's tables as her own API can reach.
  const { data: list } = await ok(
    alice.projects.create({ name: "Private list", color: "#6366f1", kind: "list" })
  );
  const { data: task } = await ok(alice.tasks.create({ title: "Private" }));
  const { data: place } = await ok(
    alice.locations.create({ name: "Home", latitude: 1, longitude: 1, radius_meters: 100 })
  );
  await ok(alice.locations.linkTask(task!.id, place!.id, "enter"));
  await ok(alice.pantry.record(list!.id, "Milk"));
  await ok(alice.aisles.learn("Milk", "dairy"));
  await ok(alice.prefs.updateTimezone("America/Los_Angeles"));
  const body = new TextEncoder().encode("secret");
  const { data: file } = await ok(
    alice.attachments.upload(task!.id, {
      fileName: "secret.txt",
      mimeType: "text/plain",
      size: body.length,
      body,
    })
  );
  await ok(alice.tasks.complete(task!.id));

  for (const { name } of inject("tables")) {
    const { data } = await mallory.client.from(name).select("*");
    // Mallory's own preferences row may exist. Anything else is a leak.
    const foreign = (data ?? []).filter((row) => row.user_id !== mallory.id);
    expect(foreign, `rows leaked from ${name}`).toEqual([]);
  }

  // The bytes are guarded by Storage's own policies, not the table's.
  const { data: bytes } = await mallory.client.storage
    .from("task-attachments")
    .download(file!.storage_path);
  expect(bytes).toBeNull();
});

it("refuses to change, delete or create another user's rows", async () => {
  const { data: task } = await ok(alice.tasks.create({ title: "Untouched" }));

  // Straight through the client, so no `user_id` filter in our code helps.
  await mallory.client.from("tasks").update({ title: "Changed" }).eq("id", task!.id);
  await mallory.client.from("tasks").delete().eq("id", task!.id);
  const { data: after } = await admin.from("tasks").select("title").eq("id", task!.id).single();
  expect(after?.title).toBe("Untouched");

  const planted = await mallory.client
    .from("tasks")
    .insert({ title: "Planted", user_id: alice.id });
  expect(planted.error).not.toBeNull();

  await mallory.client.rpc("place_task", { p_task: task!.id, p_after: null, p_before: null });
  const { data: moved } = await admin.from("tasks").select("sort_order").eq("id", task!.id).single();
  expect(moved?.sort_order).toBe(task!.sort_order);
});
