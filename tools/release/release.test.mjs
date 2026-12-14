import assert from "node:assert/strict";
import { test } from "node:test";
import { planUpdate } from "./plan-update.mjs";
import { describeFailures, report } from "./report.mjs";
import { assertCanSeeMissing, missingFrom } from "./schema.mjs";
import { checkSite } from "./site.mjs";

process.env.RETRY_WAIT_MS = "0";

/** A stand-in for PostgREST that knows these tables and functions. */
function production({ tables = {}, functions = {}, always }) {
  const answer = (status, code) => Response.json(code ? { code } : [], { status });
  return {
    url: "https://db.test",
    key: "k",
    fetch: async (href) => {
      if (always) return answer(...always);
      const { pathname, searchParams } = new URL(href);
      const name = pathname.replace("/rest/v1/", "");
      if (name.startsWith("rpc/")) {
        const args = [...searchParams.keys()].slice(0, -1).join();
        return functions[name.slice(4)] === args ? answer(400, "42703") : answer(404, "PGRST202");
      }
      if (!tables[name]) return answer(404, "PGRST205");
      const asked = searchParams.get("select").split(",");
      return asked.every((c) => tables[name].includes(c)) ? answer(200) : answer(400, "42703");
    },
  };
}

const wanted = {
  tables: [
    { name: "tasks", columns: ["id", "title"] },
    { name: "pets", columns: ["id"] },
  ],
  functions: [{ name: "place_task", args: ["p_task", "p_after"] }],
};

test("schema: nothing is missing when production has it all", async () => {
  const same = production({
    tables: { tasks: ["id", "title", "extra"], pets: ["id"] },
    functions: { place_task: "p_task,p_after" },
  });
  assert.deepEqual(await missingFrom(same, wanted), []);
});

test("schema: names each missing table, column and function", async () => {
  const behind = production({ tables: { tasks: ["id"] }, functions: { place_task: "p_task" } });
  assert.deepEqual(await missingFrom(behind, wanted), [
    "column tasks.title",
    "table pets",
    "function place_task(p_task, p_after)",
  ]);
});

test("schema: a rejected key or an outage is an error, not a pass", async () => {
  await assert.rejects(missingFrom(production({ always: [401, undefined] }), wanted), /401/);
  await assert.rejects(missingFrom(production({ always: [503, "PGRST002"] }), wanted), /PGRST002/);
});

test("schema: refuses to run against something that reports every column as present", async () => {
  await assert.rejects(assertCanSeeMissing(production({ always: [200] }), "tasks"), /would pass/);
});

const page = (text) => new Response(`${text}<script src="/_next/static/a.js"></script>`);
function site(overrides = {}) {
  const answers = {
    "/": () => page("Plan your day"),
    "/login": () => page("<title>DoDone"),
    "/demo/inbox": () => page("Sample data"),
    "/_next/static/a.js": () => new Response(""),
    "/api/calendar/events": () => new Response("{}", { status: 401 }),
    ...overrides,
  };
  return async (href) => answers[new URL(href).pathname]();
}
const failing = async (overrides) =>
  (await checkSite("https://site.test", site(overrides))).filter((c) => c.error).map((c) => c.path);

test("site: passes when every page and the API answer as expected", async () => {
  assert.deepEqual(await failing(), []);
});

test("site: a redirected API route, a wrong page and a missing script all fail", async () => {
  const redirect = () => new Response(null, { status: 307, headers: { location: "/login" } });
  assert.deepEqual(await failing({ "/api/calendar/events": redirect }), ["/api/calendar/events"]);
  assert.deepEqual(await failing({ "/login": () => page("Oops") }), ["/login"]);
  assert.deepEqual(await failing({ "/_next/static/a.js": () => new Response("", { status: 404 }) }), [
    "/",
    "/login",
    "/demo/inbox",
  ]);
});

test("site: bot protection is reported as that, not as a broken page", async () => {
  const challenge = () => new Response("", { status: 403, headers: { "x-vercel-mitigated": "challenge" } });
  const [first] = await checkSite("https://site.test", site({ "/": challenge }));
  assert.match(first.error, /bot protection/);
});

/**
 * GitHub, with these commits having passed every gate, these having passed
 * `CI passed` but not the Android job, and these updates published.
 */
function github({ passed = [], noAndroid = [], newer = [], deployments = [] }) {
  return async (path) => {
    if (path.startsWith("/compare/")) return { commits: newer.map((sha) => ({ sha })) };
    if (path.startsWith("/deployments?")) return deployments.map(([sha], id) => ({ id, sha }));
    if (path.startsWith("/deployments/")) return [{ state: deployments[path.split("/")[2]][1] }];
    const sha = path.split("/")[2];
    const ok = passed.includes(sha) || (noAndroid.includes(sha) && path.includes("CI%20passed"));
    return { check_runs: [{ app: { slug: "github-actions" }, conclusion: ok ? "success" : "failure" }] };
  };
}
const plan = async (state, { manual = false, changed = () => true } = {}) =>
  (await planUpdate({ api: github(state), sha: "now", manual, changed })).publish;

test("update: compares with the last update that was really published", async () => {
  const deployments = [["failed", "failure"], ["onPhones", "success"], ["old", "success"]];
  const comparedWith = [];
  const changed = (from) => comparedWith.push(from) > 1;
  assert.equal(await plan({ deployments }, { changed }), false);
  assert.deepEqual(comparedWith, ["onPhones"]);
});

test("update: publishes when nothing is on record", async () => {
  assert.equal(await plan({}, { changed: () => false }), true);
});

test("update: leaves it to a newer commit only once that one has passed every gate", async () => {
  assert.equal(await plan({ newer: ["next"] }), true);
  assert.equal(await plan({ newer: ["next"], noAndroid: ["next"] }), true);
  assert.equal(await plan({ newer: ["next"], passed: ["next"] }), false);
});

test("update: a run started by hand needs CI too, and ignores the path filter", async () => {
  await assert.rejects(plan({}, { manual: true }), /CI passed and Android app/);
  await assert.rejects(plan({ noAndroid: ["now"] }, { manual: true }), /^Error: Android app has not/);
  assert.equal(await plan({ passed: ["now"] }, { manual: true, changed: () => false }), true);
});

test("report: names the failed steps and skips jobs that passed or were skipped", () => {
  assert.deepEqual(
    describeFailures([
      { name: "Ok", conclusion: "success" },
      { name: "Skipped", conclusion: "skipped" },
      {
        name: "Schema",
        conclusion: "failure",
        html_url: "u",
        steps: [
          { name: "Checkout", conclusion: "success" },
          { name: "Compare", conclusion: "failure" },
        ],
      },
    ]),
    ["- [Schema](u): Compare"],
  );
});

test("report: comments on the open issue, and opens one when there is none", async () => {
  const posted = async (open) => {
    let post;
    const api = async (path, body) => (body ? (post = path) : open);
    await report({ api, failures: ["- x"], sha: "s", runUrl: "r", owner: "o" });
    return post;
  };
  assert.equal(await posted([{ number: 7, title: "A release from main failed" }]), "/issues/7/comments");
  assert.equal(await posted([{ number: 8, title: "Something else" }]), "/issues");
});
