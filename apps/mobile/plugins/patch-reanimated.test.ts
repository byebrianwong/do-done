import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyHunk, hunk, installedFile } from "../scripts/patch-reanimated.mjs";

describe("the Reanimated patch", () => {
  it("is applied to the installed package", () => {
    const source = readFileSync(installedFile(), "utf8");
    expect(source).toContain(hunk().after);
  });

  // The Android native build fails when this path holds an `=`, which is what
  // pnpm's own patchedDependencies puts there.
  it("leaves the package in a folder the Android build can read", () => {
    expect(installedFile()).not.toContain("=");
  });

  it("changes nothing the second time", () => {
    const once = applyHunk(`a\n${hunk().before}\nb`, hunk());
    expect(applyHunk(once, hunk())).toBe(once);
  });

  it("fails when the source is not the one it was written for", () => {
    expect(() => applyHunk("something else", hunk())).toThrow(/does not match/);
  });
});
