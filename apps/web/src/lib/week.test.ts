import { describe, expect, it } from "vitest";
import { todayLocalISO } from "@do-done/shared";
import { startOfWeek } from "./week";

const weekOf = (iso: string) =>
  todayLocalISO(startOfWeek(new Date(`${iso}T15:30:00`)));

describe("startOfWeek", () => {
  it("is the Sunday on or before the date", () => {
    expect(weekOf("2026-12-06")).toBe("2026-12-06"); // Sunday
    expect(weekOf("2026-12-07")).toBe("2026-12-06"); // Monday
    expect(weekOf("2026-12-12")).toBe("2026-12-06"); // Saturday
    expect(weekOf("2026-12-13")).toBe("2026-12-13"); // the next Sunday
  });

  it("crosses a month and a year", () => {
    expect(weekOf("2027-01-01")).toBe("2026-12-27");
  });

  it("leaves the date it was given alone", () => {
    const d = new Date("2026-12-09T15:30:00");
    startOfWeek(d);
    expect(d.getDate()).toBe(9);
    expect(d.getHours()).toBe(15);
  });
});
