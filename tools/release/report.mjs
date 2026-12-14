#!/usr/bin/env node
// Opens a GitHub issue naming what failed in this workflow run, or comments on
// the one already open. `--dry-run` prints it instead.
//
//   node tools/release/report.mjs [--dry-run] [a failure that is not a job here]
import { pathToFileURL } from "node:url";
import { githubApi } from "./github.mjs";

const TITLE = "A release from main failed";
const AUTHOR = "github-actions[bot]";

/** The failed jobs of a run with their failed steps, as markdown list items. */
export function describeFailures(jobs) {
  return jobs
    .filter((job) => ["failure", "timed_out"].includes(job.conclusion))
    .map((job) => {
      const steps = (job.steps ?? []).filter((s) => s.conclusion === "failure").map((s) => s.name);
      return `- [${job.name}](${job.html_url})${steps.length > 0 ? `: ${steps.join(", ")}` : ""}`;
    });
}

export async function report({ api, failures, sha, runUrl, owner }) {
  const comment = [`On ${sha}, in [this run](${runUrl}):`, "", ...failures].join("\n");
  // Anyone can open an issue with this title, so match the author too.
  const open = await api(`/issues?state=open&creator=${encodeURIComponent(AUTHOR)}&per_page=100`);
  const existing = open.find((issue) => issue.title === TITLE);
  if (existing) return api(`/issues/${existing.number}/comments`, { body: comment });
  const body = [
    comment,
    "",
    "What each failure means and how to fix it is in `docs/releases.md`. Later failures are added here as comments until this issue is closed, so close it once the cause is fixed.",
  ].join("\n");
  return api("/issues", { title: TITLE, body, assignees: [owner] });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { GITHUB_RUN_ID, GITHUB_REPOSITORY, GITHUB_REPOSITORY_OWNER, GITHUB_SERVER_URL, GITHUB_SHA } =
    process.env;
  const dryRun = process.argv.includes("--dry-run");
  const other = process.argv.slice(2).filter((arg) => arg && arg !== "--dry-run");

  const github = githubApi();
  const { jobs } = await github(`/actions/runs/${GITHUB_RUN_ID}/jobs?per_page=100`);
  const result = await report({
    api: async (path, body) => {
      if (!dryRun || !body) return github(path, body);
      console.log(`Would post to ${path}:\n\n${body.title ?? ""}\n\n${body.body}`);
      return { html_url: "(dry run)" };
    },
    failures: [...describeFailures(jobs), ...other.map((text) => `- ${text}`)],
    sha: GITHUB_SHA,
    runUrl: `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`,
    owner: GITHUB_REPOSITORY_OWNER,
  });
  console.log(result.html_url);
}
