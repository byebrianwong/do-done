import { todayLocalISO } from "@do-done/shared";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { pagesUnder } from "./routes";

/**
 * Every page loads, with data on it, without an error. `fixtures.ts` is what
 * fails a page that logs an error or gets a 5xx.
 */

async function expectHealthy(page: Page, path: string) {
  const response = await page.goto(path);
  expect(response?.status(), path).toBeLessThan(400);
  await expect(page).not.toHaveURL(/\/login/);
  await expect(page.getByRole("heading").first()).toBeVisible();
  await expect(page.getByText("Couldn’t load your tasks")).toHaveCount(0);
  await expect(page.getByText("Couldn't load projects")).toHaveCount(0);
  // A page wider than the window means something overflowed its column.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow, `${path} scrolls sideways`).toBeLessThanOrEqual(0);
}

/** Fill a pattern's `[params]`, or fail: a new dynamic page needs a value here. */
function fill(pattern: string, values: Record<string, string>): string {
  return pattern.replace(/[^/]+\/\[[^\]]+\]/g, (segment) => {
    const value = values[segment];
    if (!value) throw new Error(`pages.spec.ts has no example for ${segment}`);
    return value;
  });
}

test("every signed-in page loads with data on it", async ({ signedIn: page, account }) => {
  test.setTimeout(120_000);
  const today = todayLocalISO();
  const { data: project } = await account.projects.create({ name: "Home", color: "#22c55e" });
  const { data: list } = await account.projects.create({
    name: "Groceries",
    color: "#f97316",
    kind: "list",
  });
  const { data: task } = await account.tasks.create({
    title: "Fix the gate",
    project_id: project!.id,
    scheduled_date: today,
    tags: ["garden"],
    priority: "p1",
  });
  await account.tasks.create({ title: "Milk", project_id: list!.id });

  const examples = {
    "projects/[id]": `projects/${project!.id}`,
    "lists/[id]": `lists/${list!.id}`,
    "tags/[tag]": "tags/garden",
    "task/[id]": `task/${task!.id}`,
  };
  for (const pattern of pagesUnder("(app)")) {
    await test.step(pattern, () => expectHealthy(page, fill(pattern, examples)));
  }
});

test("every demo page loads signed out", async ({ page }) => {
  test.setTimeout(120_000);
  // The sandbox seeds itself in the browser, so its ids come from a real link.
  await page.goto("/demo/projects");
  const firstId = async (path: string, kind: string) => {
    await page.goto(path);
    const href = await page
      .locator(`main a[href^="/demo/${kind}/"]:not([href$="/shopping"])`)
      .first()
      .getAttribute("href");
    return href!.replace("/demo/", "");
  };
  const examples = {
    "projects/[id]": await firstId("/demo/projects", "projects"),
    "lists/[id]": await firstId("/demo/lists", "lists"),
    "tags/[tag]": await firstId("/demo/tags", "tags"),
  };
  for (const pattern of pagesUnder("demo")) {
    // Reached by opening a task, which tasks.spec.ts does.
    if (pattern.includes("task/[id]")) continue;
    await test.step(pattern, () => expectHealthy(page, fill(pattern, examples)));
  }
});

test("the landing page and login load signed out", async ({ page }) => {
  for (const path of ["/", "/login"]) {
    await page.goto(path);
    await expect(page.getByLabel("Email").first()).toBeVisible();
  }
});
