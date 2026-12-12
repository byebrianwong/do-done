import { describe, expect, it } from "vitest";
import {
  TASK_SIZES,
  clockFill,
  describeTaskSize,
  taskSizeIndex,
} from "./task-size.js";
import { classifyShortcutToken } from "./title-shortcuts.js";

describe("TASK_SIZES", () => {
  it("names each size by the code that sets it when typed", () => {
    for (const size of TASK_SIZES) {
      expect(classifyShortcutToken(size.code, [])).toEqual({
        kind: "estimate",
        durationMinutes: size.minutes,
      });
    }
  });
});

describe("taskSizeIndex", () => {
  it("puts an estimate in the smallest size that holds it", () => {
    expect(taskSizeIndex(null)).toBe(-1);
    expect(taskSizeIndex(10)).toBe(0);
    expect(taskSizeIndex(30)).toBe(0);
    expect(taskSizeIndex(45)).toBe(1);
    expect(taskSizeIndex(240)).toBe(3);
    expect(taskSizeIndex(481)).toBe(5);
    expect(taskSizeIndex(5000)).toBe(5);
  });
});

describe("describeTaskSize", () => {
  it("names the size and its time", () => {
    expect(describeTaskSize(null)).toBeNull();
    expect(describeTaskSize(30)).toBe("Extra small · <30m");
    expect(describeTaskSize(60)).toBe("Small · 1h");
    expect(describeTaskSize(960)).toBe("Huge · 16h+");
  });

  it("keeps the exact time of an estimate that is not a preset", () => {
    expect(describeTaskSize(45)).toBe("Small · 45m");
    expect(describeTaskSize(90)).toBe("Medium · 1h 30m");
  });
});

describe("clockFill", () => {
  it("doubles with each size until the face is full", () => {
    const fills = TASK_SIZES.map((size) => clockFill(size.minutes));
    for (let i = 1; i < fills.length - 1; i++) {
      expect(fills[i]).toBeCloseTo(fills[i - 1]! * 2);
    }
    expect(fills.at(-1)).toBe(1);
  });

  it("is empty with no estimate and never passes full", () => {
    expect(clockFill(null)).toBe(0);
    expect(clockFill(60)).toBeCloseTo(1 / 12);
    expect(clockFill(10_000)).toBe(1);
  });
});
