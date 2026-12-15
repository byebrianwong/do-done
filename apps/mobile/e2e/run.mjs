#!/usr/bin/env node
// Runs the emulator tests against e2e/build/app.apk.
//
//   node e2e/run.mjs                 every flow
//   node e2e/run.mjs shopping-list   only the flows named
//
// Needs `pnpm db:start`, an APK from build-apk.mjs and one running emulator.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { createAccount } from "./lib/accounts.mjs";
import { adb, bootId, hideErrorDialogs, mobileRoot, phone, pickEmulator, waitForBoot } from "./lib/android.mjs";
import { APP_ID, WEB_APP_PORT } from "./lib/constants.mjs";
import { scenarios } from "./lib/scenarios.mjs";

const flowsDir = join(mobileRoot, "e2e/flows");
const results = join(mobileRoot, "e2e/results");
const apk = join(mobileRoot, "e2e/build/app.apk");

const files = readdirSync(flowsDir).filter((f) => f.endsWith(".yaml")).map((f) => basename(f, ".yaml"));
const unpaired = [
  ...files.filter((f) => !scenarios[f]),
  ...Object.keys(scenarios).filter((s) => !files.includes(s)),
];
if (unpaired.length) throw new Error(`No flow or no scenario for: ${unpaired.join(", ")}`);
const wanted = process.argv.slice(2);
const unknown = wanted.filter((name) => !scenarios[name]);
if (unknown.length) throw new Error(`No such flow: ${unknown.join(", ")}`);
const names = wanted.length ? wanted : files.sort();

if (!existsSync(apk)) throw new Error("No APK. Run `node e2e/build-apk.mjs` first.");
const serial = pickEmulator();

// The phone, the accounts and the seeded dates all use a zone where it is now
// mid-morning. A run that crossed midnight would see "today" change under it.
let offset = 10 - new Date().getUTCHours();
// Zones stop at twelve hours behind UTC. The same clock time exists ahead of it.
if (offset < -12) offset += 24;
// Etc/GMT names have the sign reversed: Etc/GMT+8 is eight hours behind UTC.
const timezone = offset === 0 ? "Etc/GMT" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;
const day = (offsetDays) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(Date.now() + offsetDays * 86_400_000);

// Answers as the DoDone web app, which the phone asks for calendar events. The
// flows ask it too, for a scenario's `gesture` (see ../lib/gesture.js).
const webApp = createServer(async (request, response) => {
  const { pathname } = new URL(request.url, "http://localhost");
  let status = 404;
  let body = { error: "not found" };
  if (pathname === "/api/calendar/events") {
    status = 200;
    body = { events: [calendarEvent()] };
  } else if (pathname.startsWith("/gesture/")) {
    const name = pathname.slice("/gesture/".length);
    try {
      await scenarios[name].gesture(accounts.get(name), phone(serial));
      status = 200;
      body = {};
    } catch (error) {
      status = 500;
      body = { error: error.message };
    }
  }
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
});
function calendarEvent() {
  const zone = `${offset < 0 ? "-" : "+"}${String(Math.abs(offset)).padStart(2, "0")}:00`;
  return {
    id: "e2e-event",
    calendar_id: "e2e",
    calendar_name: "Work",
    color: "#0ea5e9",
    title: "Team lunch",
    all_day: false,
    start_date: null,
    end_date: null,
    start: `${day(0)}T12:00:00${zone}`,
    end: `${day(0)}T13:00:00${zone}`,
    location: null,
    html_link: null,
  };
}

/** The accounts of the attempt in progress, by flow. */
const accounts = new Map();

/** Removes the attempt's accounts. E2E_KEEP=1 leaves one signed in to look at. */
async function removeAccounts() {
  for (const account of process.env.E2E_KEEP === "1" ? [] : accounts.values()) {
    await account.remove().catch((error) => console.error(`Could not remove ${account.email}: ${error.message}`));
  }
  accounts.clear();
}

/** Seeds the accounts, runs the flows, and returns what went wrong. */
async function runFlows() {
  // Short, because the emulator types them one key at a time.
  const run = randomUUID().slice(0, 6);
  const password = randomUUID().slice(0, 8);
  const failures = [];
  rmSync(results, { recursive: true, force: true });
  mkdirSync(results, { recursive: true });

  for (const name of names) {
    const account = await createAccount({ email: `${name}-${run}@example.test`, password, timezone });
    accounts.set(name, account);
    await scenarios[name].seed(account, day);
  }

  adb(serial, "install", "-r", apk);
  adb(serial, "shell", "cmd", "alarm", "set-timezone", timezone);
  hideErrorDialogs(serial);
  adb(serial, "logcat", "-G", "16M");
  adb(serial, "logcat", "-c");

  const installed = join(homedir(), ".maestro/bin/maestro");
  const maestro = existsSync(installed) ? installed : "maestro";
  // Not spawnSync: the web app above has to keep answering while this runs.
  const child = spawn(
    maestro,
    [
      "--device", serial, "test",
      "-e", `RUN=${run}`, "-e", `PASSWORD=${password}`,
      "--format", "junit", "--output", join(results, "junit.xml"),
      "--test-output-dir", join(results, "maestro"),
      ...names.map((name) => join(flowsDir, `${name}.yaml`)),
    ],
    { stdio: "inherit", env: { ...process.env, MAESTRO_CLI_NO_ANALYTICS: "1" } },
  );
  const [status] = await once(child, "exit");
  if (status !== 0) failures.push("A flow failed. See above.");

  for (const name of names) {
    try {
      await scenarios[name].check?.(accounts.get(name), day);
    } catch (error) {
      failures.push(`${name}: the database is not as the flow should leave it.\n${error.message}`);
    }
  }

  // A crash, a freeze or an uncaught JS error fails the run even when every
  // flow passed.
  await waitForBoot(serial);
  const log = adb(serial, "logcat", "-d");
  writeFileSync(join(results, "logcat.txt"), log);
  const lines = log.split("\n");
  // A crash report is many lines with the app's name on one of them. They share
  // a process id, the third column.
  const pid = (line) => line.split(/\s+/)[2];
  const crashed = new Set(
    lines.filter((line) => / E AndroidRuntime: /.test(line) && line.includes(APP_ID)).map(pid),
  );
  const errors = lines.filter(
    (line) =>
      / E ReactNativeJS?: /.test(line) ||
      (/ E AndroidRuntime: /.test(line) && crashed.has(pid(line))) ||
      line.includes(`ANR in ${APP_ID}`) ||
      (/ F (DEBUG|libc) +: /.test(line) && line.includes("dodone")),
  );
  if (errors.length) failures.push(`The app logged errors:\n${errors.slice(0, 20).join("\n")}`);
  return failures;
}

let failures;
try {
  await new Promise((done, fail) => webApp.on("error", fail).listen(WEB_APP_PORT, done));
  await waitForBoot(serial);
  const boot = bootId(serial);
  failures = await runFlows();
  // The emulated phone's kernel sometimes panics on a CI machine, and the phone
  // restarts under the tests. That says nothing about the app, so run them
  // again, once. Nothing else is retried here.
  if (failures.length && bootId(serial) !== boot) {
    console.log("\nThe emulator restarted during the run. Starting again.\n");
    await removeAccounts();
    failures = await runFlows();
  }
} finally {
  webApp.close();
  webApp.closeAllConnections();
  await removeAccounts();
}

if (failures.length) {
  console.error(`\n${failures.join("\n\n")}\n\nScreenshots and logs: ${results}`);
  process.exit(1);
}
console.log(`\nAll ${names.length} flows passed.`);
