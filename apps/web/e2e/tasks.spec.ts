import type { Page } from "@playwright/test";
import { addDaysLocalISO } from "@do-done/shared";
import { expect, test } from "./fixtures";

/**
 * What a user does every day, checked in the database and not only on screen.
 * An optimistic list looks right even when the write was rejected.
 */

const row = (page: Page, title: string) =>
  page.locator("main [data-task-shell]").filter({ hasText: title });

async function quickAdd(page: Page, text: string) {
  // Scoped to the bar: the sidebar has an "Add task" button too.
  const bar = page
    .locator("form")
    .filter({ has: page.getByRole("textbox", { name: "Add a task" }) });
  await bar.getByRole("textbox").fill(text);
  await bar.getByRole("button", { name: "Add task", exact: true }).click();
}

test("add a task with a date and priority, and find it in Upcoming after a reload", async ({
  signedIn: page,
  account,
}) => {
  await quickAdd(page, "Pay the rent tomorrow p1");
  await expect(row(page, "Pay the rent")).toBeVisible();

  const { data } = await account.tasks.getInbox();
  expect(data).toMatchObject([
    { title: "Pay the rent", priority: "p1", status: "inbox", deadline_date: null },
  ]);
  expect(data[0]!.scheduled_date).not.toBeNull();

  await page.goto("/upcoming");
  await expect(row(page, "Pay the rent")).toBeVisible();
});

test("complete a task, undo it, and complete it again", async ({ signedIn: page, account }) => {
  const { data: task } = await account.tasks.create({ title: "Water the plants" });
  const status = async () => (await account.tasks.getById(task!.id)).data?.status;
  await page.reload();

  await row(page, "Water the plants").getByRole("button", { name: "Mark complete" }).click();
  await expect.poll(status).toBe("done");
  await expect(row(page, "Water the plants")).toHaveCount(0);

  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect.poll(status).toBe("inbox");
  await expect(row(page, "Water the plants")).toBeVisible();

  await row(page, "Water the plants").getByRole("button", { name: "Mark complete" }).click();
  await expect.poll(status).toBe("done");
  await page.goto("/completed");
  await expect(row(page, "Water the plants")).toBeVisible();
});

// #249: both apps came back 403 here, and every unit test passed.
test("delete a task, undo it, and get the same task back", async ({ signedIn: page, account }) => {
  const { data: task } = await account.tasks.create({ title: "Old receipt" });
  const exists = async () => (await account.tasks.getById(task!.id)).data !== null;
  await page.reload();

  await row(page, "Old receipt").click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Delete/ }).click();
  await expect.poll(exists).toBe(false);
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect.poll(exists).toBe(true);
  await page.reload();
  await expect(row(page, "Old receipt")).toBeVisible();
});

// KNOWN BUG, cause not found. Undo restores the task in the database, but the
// list often does not show it until the page is reloaded. It fails most runs
// when the deleted task was the only one in the list. Moving the delete onto
// RowMotionProvider's refresh queue did not fix it. Remove `.fixme` to work on it.
test.fixme("an undone delete comes back on screen without a reload", async ({
  signedIn: page,
  account,
}) => {
  await account.tasks.create({ title: "Old receipt" });
  await page.reload();
  await row(page, "Old receipt").click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Delete/ }).click();
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect(row(page, "Old receipt")).toBeVisible();
});

test("edits in the task editor save by themselves and survive a reload", async ({
  signedIn: page,
  account,
}) => {
  const { data: task } = await account.tasks.create({ title: "Draft" });
  await page.reload();
  await row(page, "Draft").getByText("Draft").click();
  await expect(page).toHaveURL(new RegExp(`task=${task!.id}`));

  await page.getByRole("textbox", { name: "Task title" }).fill("Final title");
  await page.getByRole("button", { name: /^Close/ }).click();

  await expect.poll(async () => (await account.tasks.getById(task!.id)).data?.title).toBe(
    "Final title"
  );
  await page.reload();
  await expect(row(page, "Final title")).toBeVisible();
});

test("a shopping list takes items typed in a burst, and keeps them out of Today", async ({
  signedIn: page,
  account,
}) => {
  const { data: list } = await account.projects.create({
    name: "Groceries",
    color: "#f97316",
    kind: "list",
  });
  await page.goto(`/lists/${list!.id}`);
  const composer = page.getByRole("textbox").first();
  // Slow the writes down, so each item is typed while the last is still saving.
  // Enter used to do nothing until the write before it had finished.
  await page.route("**/rest/v1/tasks*", async (route) => {
    if (route.request().method() === "POST") await new Promise((r) => setTimeout(r, 400));
    await route.continue();
  });
  for (const item of ["Milk @Target", "Bananas", "Eggs"]) {
    await composer.fill(item);
    await composer.press("Enter");
  }
  await expect(page.getByRole("button", { name: "Bananas", exact: true })).toBeVisible();
  await expect
    .poll(async () => (await account.tasks.listItems(list!.id)).data.map((t) => t.title).sort())
    .toEqual(["Bananas", "Eggs", "Milk"]);

  await page.goto("/today");
  await expect(page.getByRole("main").getByText("Milk")).toHaveCount(0);
});

test("a task dated in the past shows as overdue on Today", async ({ signedIn: page, account }) => {
  await account.tasks.create({ title: "Late one", scheduled_date: addDaysLocalISO(-3) });
  await page.goto("/today");
  await expect(page.getByRole("main").getByText("Late one")).toBeVisible();
});

test("the demo sandbox works without an account", async ({ page }) => {
  await page.goto("/demo/inbox");
  await quickAdd(page, "Try the sandbox");
  await expect(row(page, "Try the sandbox")).toBeVisible();
  // One click, straight after adding. The quick-add bar used to collapse on
  // mouse-down, which moved the rows out from under the pointer and lost it.
  await row(page, "Try the sandbox").getByRole("button", { name: "Mark complete" }).click();
  await expect(row(page, "Try the sandbox")).toHaveCount(0);
});
