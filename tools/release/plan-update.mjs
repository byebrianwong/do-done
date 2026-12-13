#!/usr/bin/env node
// Decides whether eas-update.yml publishes this commit to phones, and writes
// `publish=true` or `publish=false` for the jobs after it.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { githubApi } from "./github.mjs";

/** The last job in ci.yml. */
const GATE = "CI passed";
/** The `environment` of the publish job. GitHub records a deployment for each. */
const ENVIRONMENT = "mobile-preview";
/** What ends up in the bundle. A commit that touches none of it has nothing to publish. */
const PATHS = ["apps/mobile", "packages", ".github/workflows/eas-update.yml"];

async function gatePassed(api, sha) {
  const result = await api(`/commits/${sha}/check-runs?check_name=${encodeURIComponent(GATE)}`);
  return (result?.check_runs ?? []).some(
    (run) => run.app.slug === "github-actions" && run.conclusion === "success",
  );
}

async function lastPublished(api) {
  const deployments = await api(`/deployments?environment=${ENVIRONMENT}&per_page=30`);
  for (const { id, sha } of deployments ?? []) {
    const statuses = await api(`/deployments/${id}/statuses`);
    if (statuses.some((status) => status.state === "success")) return sha;
  }
  return null;
}

/**
 * `changed(from, to)` says whether any of PATHS differ between two commits.
 * Throws when someone asks for a commit that CI has not passed.
 */
export async function planUpdate({ api, sha, manual, changed }) {
  if (manual) {
    if (!(await gatePassed(api, sha))) {
      throw new Error(`"${GATE}" has not succeeded on ${sha}. Wait for CI, or fix it, then run this again.`);
    }
    return { publish: true, reason: "Started by hand." };
  }

  // Two merges close together can finish CI in either order. Publishing the
  // older one last would move phones backwards.
  const { commits } = await api(`/compare/${sha}...main`);
  for (const newer of commits) {
    if (await gatePassed(api, newer.sha)) {
      return { publish: false, reason: `${newer.sha} is newer and has passed CI, so its run publishes.` };
    }
  }

  // Compared with what phones have, not with the previous commit. If CI fails
  // on a phone change and the fix only touches the web app, the fix's run still
  // has that phone change to publish.
  const last = await lastPublished(api);
  if (last && !changed(last, sha)) {
    return { publish: false, reason: `Nothing phones use has changed since ${last}, the last one published.` };
  }
  return { publish: true, reason: last ? `Phones have ${last}.` : "No earlier update is on record." };
}

function changedInGit(from, to) {
  const git = (...args) => execFileSync("git", args, { stdio: "ignore" });
  try {
    git("fetch", "--depth=1", "origin", from);
    git("diff", "--quiet", from, to, "--", ...PATHS);
    return false;
  } catch {
    // Either they differ, or git could not say. Publishing the same code twice
    // does no harm, and skipping a change would.
    return true;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { publish, reason } = await planUpdate({
    api: githubApi(),
    sha: process.env.GITHUB_SHA,
    manual: process.env.GITHUB_EVENT_NAME === "workflow_dispatch",
    changed: changedInGit,
  });
  console.log(`::notice title=${publish ? "Publishing" : "Not publishing"}::${reason}`);
  appendFileSync(process.env.GITHUB_OUTPUT, `publish=${publish}\n`);
}
