import { describe, expect, it } from "vitest";
import { RECURRENCE_PRESETS } from "./task-row.js";
import {
  NO_REPEAT_LABEL,
  repeatButtonLabel,
  repeatChoices,
} from "./repeat-options.js";

describe("repeatChoices", () => {
  it("offers every shared preset, in order, with the null one named as a choice", () => {
    const choices = repeatChoices(null);
    expect(choices.map((c) => c.rule)).toEqual(
      RECURRENCE_PRESETS.map((p) => p.rule)
    );
    expect(choices[0]).toMatchObject({
      rule: null,
      label: NO_REPEAT_LABEL,
      selected: true,
    });
    expect(choices.filter((c) => c.selected)).toHaveLength(1);
  });

  it("marks the preset the task already uses", () => {
    const choices = repeatChoices("FREQ=WEEKLY");
    expect(choices.filter((c) => c.selected).map((c) => c.label)).toEqual([
      "Weekly",
    ]);
    expect(choices).toHaveLength(RECURRENCE_PRESETS.length);
  });

  it("adds a selected row for a rule that is not a preset", () => {
    const choices = repeatChoices("FREQ=WEEKLY;BYDAY=MO,FR");
    expect(choices).toHaveLength(RECURRENCE_PRESETS.length + 1);
    const last = choices[choices.length - 1];
    expect(last).toMatchObject({
      rule: "FREQ=WEEKLY;BYDAY=MO,FR",
      label: "Mon, Fri",
      selected: true,
    });
    expect(choices.filter((c) => c.selected)).toHaveLength(1);
  });

  it("treats an empty string as no rule", () => {
    expect(repeatChoices("")[0].selected).toBe(true);
  });
});

describe("repeatButtonLabel", () => {
  it("says Repeat when unset", () => {
    expect(repeatButtonLabel(null)).toBe("Repeat");
  });

  it("uses the shared preset label", () => {
    expect(repeatButtonLabel("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR")).toBe(
      "Weekdays"
    );
  });

  it("falls back to formatRrule for a custom rule", () => {
    expect(repeatButtonLabel("FREQ=DAILY;INTERVAL=3")).toBe("Every 3 days");
  });
});
