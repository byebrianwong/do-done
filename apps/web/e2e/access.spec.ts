import { MCP_TOKEN } from "./constants.mjs";
import { expect, test } from "./fixtures";
import { apiPathsUsedByMobile, pagesUnder } from "./routes";

test("a signed-out visitor is sent to login, and back after signing in", async ({
  page,
  account,
}) => {
  const { data: task } = await account.tasks.create({ title: "Shared link" });
  await page.goto(`/task/${task!.id}`);
  await expect(page).toHaveURL(`/login?next=${encodeURIComponent(`/task/${task!.id}`)}`);

  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).first().click();
  await expect(page).toHaveURL(new RegExp(`/task/${task!.id}`));
  await expect(page.getByText("Shared link").first()).toBeVisible();
});

test("no signed-in page is readable signed out", async ({ request }) => {
  for (const path of pagesUnder("(app)").filter((p) => !p.includes("["))) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(307);
    expect(response.headers().location, path).toContain("/login");
  }
});

/**
 * #354: the phone sends a Bearer token and no cookie. A route missing from
 * PUBLIC_PATHS redirected it to the login page, and the phone read that page's
 * HTML as a failed calendar.
 */
test.describe("routes the phone calls", () => {
  const paths = apiPathsUsedByMobile();

  test("there are some", () => expect(paths.length).toBeGreaterThan(5));

  for (const path of paths) {
    test(`${path} answers the phone itself instead of redirecting`, async ({ request }) => {
      for (const method of ["GET", "POST"]) {
        // An expired token is what the phone holds after a night asleep.
        const response = await request.fetch(path, {
          method,
          maxRedirects: 0,
          headers: { authorization: "Bearer expired" },
        });
        // 405 is fine: it means the route exists and handles the other method.
        expect([401, 405], `${method} ${path}`).toContain(response.status());
      }
    });
  }

  test("calendar events accepts the phone's token", async ({ request, account }) => {
    const response = await request.get(
      "/api/calendar/events?start=2026-01-01&end=2026-01-03&tz=America/Los_Angeles",
      { headers: { authorization: `Bearer ${account.accessToken}` } }
    );
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("application/json");
  });
});

test.describe("MCP", () => {
  const call = (method: string, params: unknown = {}) => ({
    headers: { accept: "application/json, text/event-stream" },
    data: { jsonrpc: "2.0", id: 1, method, params },
  });

  test("refuses a call with no token or a wrong one", async ({ request }) => {
    const attempts: Record<string, string>[] = [{}, { authorization: "Bearer wrong" }];
    for (const headers of attempts) {
      const options = call("tools/list");
      const response = await request.post("/api/mcp", {
        ...options,
        headers: { ...options.headers, ...headers },
      });
      expect(response.status()).toBe(401);
    }
  });

  test("creates a task and finds it again", async ({ request }) => {
    const tool = async (name: string, args: unknown) => {
      const options = call("tools/call", { name, arguments: args });
      const response = await request.post("/api/mcp", {
        ...options,
        headers: { ...options.headers, authorization: `Bearer ${MCP_TOKEN}` },
      });
      expect(response.status()).toBe(200);
      const body = await response.text();
      expect(body).not.toContain('"isError":true');
      return body;
    };
    const title = `From MCP ${Date.now()}`;
    await tool("create_task", { title });
    expect(await tool("search_tasks", { query: title })).toContain(title);
    await tool("get_agenda", {});
  });
});
