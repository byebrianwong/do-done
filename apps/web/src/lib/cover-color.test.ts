import { describe, expect, it } from "vitest";
import { PROJECT_COLOR_OPTIONS, hexToRgb } from "@do-done/shared";
import { contrastWithWhite, coverBase } from "./cover-color";

describe("coverBase", () => {
  it("makes every project colour dark enough for white text", () => {
    for (const option of PROJECT_COLOR_OPTIONS) {
      const hex = typeof option === "string" ? option : option.value;
      expect(contrastWithWhite(coverBase(hex, "#6366f1"))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("leaves a colour alone when white already reads on it", () => {
    expect(coverBase("#1d4ed8", "#6366f1")).toEqual(hexToRgb("#1d4ed8"));
  });

  it("falls back when the project's colour is not a hex value", () => {
    expect(coverBase("tomato", "#1d4ed8")).toEqual(hexToRgb("#1d4ed8"));
  });
});
