import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const web = resolve(import.meta.dirname, "..");
const mobile = resolve(web, "../mobile");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name.startsWith(".")) return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

/**
 * Every page under `src/app/<dir>`, as a route pattern. Read from disk, so a
 * new page is tested without anyone adding it to a list.
 */
export function pagesUnder(dir: string): string[] {
  const root = join(web, "src/app");
  return walk(join(root, dir))
    .filter((file) => file.endsWith("/page.tsx"))
    .map((file) => "/" + relative(root, file).replace(/\/?page\.tsx$/, "").replace(/\([^)]+\)\/?/g, ""))
    .sort();
}

/** Every API path the phone app names in its source. */
export function apiPathsUsedByMobile(): string[] {
  const paths = ["lib", "components", "app"]
    .flatMap((dir) => walk(join(mobile, dir)))
    .filter((file) => /\.tsx?$/.test(file) && !file.includes(".test."))
    .flatMap((file) => readFileSync(file, "utf8").match(/\/api\/[a-z][a-z/-]*[a-z]/g) ?? []);
  return [...new Set(paths)].sort();
}
