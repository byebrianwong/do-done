import { randomUUID } from "node:crypto";
import { test as base, expect, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { ProjectsApi, TasksApi, UserPrefsApi } from "@do-done/api-client";
import { localSupabase } from "../../../tools/testing/local-supabase.mjs";

export { expect };

const { url, anonKey, serviceKey } = localSupabase();
const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, serviceKey, noSession);

export interface Account {
  id: string;
  email: string;
  password: string;
  accessToken: string;
  client: SupabaseClient;
  tasks: TasksApi;
  projects: ProjectsApi;
}

/**
 * Messages that do not mean the app is broken. Keep this short: every entry is
 * something the suite can no longer catch.
 */
const IGNORED_CONSOLE = [
  // Headless Chrome has no GPU, so three.js warns about the software fallback.
  /WebGL|GPU stall|GL Driver Message/i,
  // A request the browser cancelled because the test navigated away. One the
  // server refused is still caught, by its status below.
  /TypeError: Failed to fetch/,
];

export const test = base.extend<{ account: Account; signedIn: Page; problems: string[] }>({
  /**
   * Fails any test during which the page threw, logged an error, got a 5xx, or had a
   * database call rejected, whatever the test itself was checking.
   */
  problems: [
    async ({ page }, use, testInfo) => {
      const problems: string[] = [];
      const where = () => `(on ${new URL(page.url()).pathname})`;
      page.on("pageerror", (error) => problems.push(`uncaught: ${error.message} ${where()}`));
      page.on("console", (message) => {
        if (message.type() !== "error") return;
        if (IGNORED_CONSOLE.some((pattern) => pattern.test(message.text()))) return;
        problems.push(`console: ${message.text()} ${where()}`);
      });
      page.on("response", (response) => {
        const status = response.status();
        // A rejected database or Storage call is a bug even when the screen
        // looks right, because lists update before the write lands.
        const isData = /\/(rest|storage)\/v1\//.test(response.url());
        if (status >= 500 || (isData && status >= 400)) {
          problems.push(`${status} ${response.request().method()} ${response.url()}`);
        }
      });
      await use(problems);
      if (testInfo.status === "passed") expect(problems).toEqual([]);
    },
    { auto: true },
  ],

  /** A new account with no data. Deleted afterwards. */
  account: async ({}, use) => {
    const email = `e2e-${randomUUID()}@example.test`;
    const password = randomUUID();
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (error) throw error;

    const client = createClient(url, anonKey, noSession);
    const session = await client.auth.signInWithPassword({ email, password });
    if (session.error) throw session.error;
    const id = data.user.id;
    await new UserPrefsApi(client, id).updateTimezone("America/Los_Angeles");

    await use({
      id,
      email,
      password,
      accessToken: session.data.session.access_token,
      client,
      tasks: new TasksApi(client, id),
      projects: new ProjectsApi(client, id),
    });
    await admin.auth.admin.deleteUser(id);
  },

  /** The page, signed in through the real login form. */
  signedIn: async ({ page, account }, use) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill(account.email);
    await page.getByLabel("Password").fill(account.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).first().click();
    await page.waitForURL("**/inbox");
    await use(page);
  },
});
