#!/usr/bin/env node
// Asks the live site for a few pages and fails if one is wrong. It sends only
// GET and HEAD requests with no session, so it cannot write anything.
//
// It does not run the pages' JavaScript. The browser tests in apps/web/e2e do
// that, against a local build.
//
// Requests go out one at a time, and each script is asked for once. Vercel's bot
// protection blocks an address that sends many at once. Do not run this in a
// loop: it would block you from the site too.
//
//   node tools/release/site.mjs [https://other-host]
import { pathToFileURL } from "node:url";
import { retry } from "./retry.mjs";

const LIVE = "https://dodone.byebrianwong.com";

/** `text` is something the server renders on that page. */
const PAGES = [
  { path: "/", text: "Plan your day" },
  { path: "/login", text: "<title>DoDone" },
  { path: "/demo/inbox", text: "Sample data" },
];

async function request(url, fetch, method = "GET") {
  const response = await fetch(url, { method, redirect: "manual", signal: AbortSignal.timeout(20_000) });
  if (response.headers.get("x-vercel-mitigated")) {
    throw new Error("Vercel's bot protection answered instead of the site, so this says nothing about the site");
  }
  return response;
}

async function checkPage(site, { path, text }, { fetch, loaded }) {
  const response = await request(site + path, fetch);
  if (response.status !== 200) throw new Error(`answered ${response.status}, expected 200`);
  const html = await response.text();
  if (!html.includes(text)) throw new Error(`the page does not contain "${text}"`);

  // A page whose scripts are gone still answers 200 and then does nothing.
  const scripts = new Set(html.match(/\/_next\/static\/[^"'\\ ]+\.js/g));
  if (scripts.size === 0) throw new Error("the page loads no scripts");
  for (const script of scripts) {
    if (loaded.has(script)) continue;
    const { status } = await request(site + script, fetch, "HEAD");
    if (status !== 200) throw new Error(`its script ${script} answered ${status}`);
    loaded.add(script);
  }
}

// The phone calls this route with a token and no cookie. When the auth proxy
// redirected it to /login, the phone got a page of HTML with a 200.
async function checkApi(site, { fetch }) {
  const response = await request(`${site}/api/calendar/events`, fetch);
  if (response.status !== 401) throw new Error(`answered ${response.status}, expected 401`);
}

/** One entry per check, with `error` null when it passed. */
export async function checkSite(site, fetch) {
  const context = { fetch, loaded: new Set() };
  const checks = [
    ...PAGES.map((page) => ({ path: page.path, run: () => checkPage(site, page, context) })),
    { path: "/api/calendar/events", run: () => checkApi(site, context) },
  ];
  const results = [];
  for (const { path, run } of checks) {
    const error = await retry(run).then(() => null, (reason) => reason.message);
    results.push({ path, error });
  }
  return results;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const site = process.argv[2] ?? LIVE;
  console.log(site);
  for (const { path, error } of await checkSite(site, fetch)) {
    console.log(error ? `  FAIL ${path}: ${error}` : `  ok   ${path}`);
    if (error) process.exitCode = 1;
  }
}
