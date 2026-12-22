// What each flow in ../flows starts from, and what it must leave in the
// database. The key is the flow's file name.
//
// `gesture` is for a step Maestro is too slow for. The flow asks for it with
// `runScript: ../lib/gesture.js`.
//
// `check` matters as much as the flow. Lists update before the write lands, so
// a screen can look right after a write that never reached the server.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { ok } from "./accounts.mjs";
import { mobileRoot } from "./android.mjs";

const PNG = readFileSync(join(mobileRoot, "assets/images/favicon.png"));

export const scenarios = {
  "task-rows": {
    async seed({ tasks, projects }, day) {
      const home = await ok(projects.create({ name: "Home", color: "#16a34a" }));
      await ok(tasks.create({ title: "Water the plants", status: "not_started" }));
      await ok(
        tasks.create({
          title: "Pay the rent",
          status: "not_started",
          project_id: home.id,
          scheduled_date: day(0),
        }),
      );
      const trip = await ok(tasks.create({ title: "Plan the trip", status: "not_started" }));
      await ok(tasks.create({ title: "Book a hotel", status: "not_started", parent_task_id: trip.id }));
    },
  },

  agenda: {
    async seed({ tasks }, day) {
      await ok(tasks.create({ title: "Return the library books", status: "next", scheduled_date: day(-3) }));
      await ok(tasks.create({ title: "Call the bank", status: "next", scheduled_date: day(0) }));
      await ok(tasks.create({ title: "Renew the passport", status: "next", scheduled_date: day(1) }));
    },
    async check({ row }, day) {
      const { scheduled_date } = await row("Return the library books");
      assert.equal(scheduled_date, day(1), '"Reschedule all" moves the overdue task');
    },
  },

  "empty-account": { async seed() {} },

  "shopping-list": {
    async seed({ tasks, projects }) {
      const list = await ok(projects.create({ name: "Groceries", color: "#f59e0b", kind: "list" }));
      const item = { project_id: list.id, status: "not_started" };
      await ok(tasks.create({ ...item, title: "Oat milk", tags: ["at:Target"] }));
      await ok(tasks.create({ ...item, title: "Bananas" }));
    },
    async check({ row }) {
      assert.equal((await row("Oat milk")).status, "done");
      assert.equal((await row("Bananas")).status, "not_started");
    },
  },

  "complete-and-undo": {
    async seed({ tasks }, day) {
      for (const title of ["Mow the lawn", "Sweep the porch", "Empty the bins"]) {
        await ok(tasks.create({ title, status: "next", scheduled_date: day(0) }));
      }
    },
    /** Complete the third row with a swipe, then press Undo before it goes. */
    async gesture({ row }, phone) {
      // A busy emulator can drop a swipe, so there are four tries. One that is
      // broken fails all of them. Without the check on the row, a swipe that did
      // nothing would look like one undone.
      const done = async () => {
        for (const deadline = Date.now() + 4_000; Date.now() < deadline; await setTimeout(100)) {
          if ((await row("Mow the lawn")).status === "done") return true;
        }
        return false;
      };
      for (let attempt = 1; ; attempt++) {
        await phone.swipe([8, 46.3], [85, 46.3]);
        if (await done()) {
          console.log(`The swipe took ${attempt} of 4 tries.`);
          break;
        }
        if (attempt === 4) throw new Error("The swipe did not complete the task.");
      }
      // The toast appears once the write has landed, and stays nine seconds.
      await setTimeout(1_500);
      await phone.tap([60, 87]);
    },
    async check({ row }, day) {
      assert.equal((await row("Mow the lawn")).status, "next", "undo reopens the task");
      assert.equal((await row("Sweep the porch")).status, "done");
      assert.equal((await row("Empty the bins")).scheduled_date, day(1));
    },
  },

  "bulk-undo": {
    async seed({ tasks }, day) {
      for (const title of ["Mow the lawn", "Sweep the porch", "Empty the bins"]) {
        await ok(tasks.create({ title, status: "next", scheduled_date: day(0) }));
      }
    },
    /**
     * Press Delete, then Undo once the delete has reached the database. Both are
     * here because Maestro waits for the screen to settle after a tap. The
     * toast's countdown never settles, so it waited 11 seconds and the toast was
     * gone.
     */
    async gesture({ row }, phone) {
      await phone.tap([89, 93]);
      const deleted = async () =>
        (await Promise.all(["Sweep the porch", "Empty the bins"].map(row))).every((t) => t.deleted_at);
      for (const deadline = Date.now() + 8_000; !(await deleted()); await setTimeout(100)) {
        if (Date.now() > deadline) throw new Error("The tasks were not deleted.");
      }
      await setTimeout(1_500);
      // The toast is as wide as its text, so Undo is further left here than it
      // is after a longer message.
      await phone.tap([43, 87]);
    },
    async check({ row }) {
      for (const title of ["Mow the lawn", "Sweep the porch", "Empty the bins"]) {
        assert.equal((await row(title)).deleted_at, null, `"${title}" is back`);
      }
    },
  },

  "quick-add": {
    async seed() {},
    async check({ row }, day) {
      const task = await row("Buy stamps");
      assert.equal(task.scheduled_date, day(0), "a task added on Today is scheduled today");
      assert.equal(task.status, "inbox");
    },
  },

  "task-editor": {
    async seed({ tasks, attachments }, day) {
      const task = await ok(tasks.create({ title: "Fix the fence", status: "next", scheduled_date: day(0) }));
      const files = [
        ["fence.png", "image/png", PNG],
        ["measurements.md", "text/markdown", Buffer.from("Twelve panels, two posts short.\n")],
      ];
      for (const [fileName, mimeType, body] of files) {
        await ok(attachments.upload(task.id, { fileName, mimeType, size: body.length, body }));
      }
    },
    async check({ row }) {
      const task = await row("Fix the fence");
      assert.equal(task.description, "Ask next door first");
      assert.equal(task.recurrence_rule, "FREQ=WEEKLY");
    },
  },
};
