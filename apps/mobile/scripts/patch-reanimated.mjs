// Applies patches/react-native-reanimated-4.1.7.patch to the installed package.
// Runs as this package's `postinstall`, so every `pnpm install` applies it.
//
// pnpm's own `patchedDependencies` cannot be used here. It names the package's
// folder `...@4.1.7_patch_hash=<hash>`, and the Android native build passes that
// path to a tool that reads the `=` as the end of an option name. Every Gradle
// build then fails with "no such option".
import { readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const mobile = join(dirname(fileURLToPath(import.meta.url)), "..");
const VERSION = "4.1.7";

/** The one hunk of the patch, as the text to find and the text to put there. */
export function readHunk(patch) {
  const lines = patch.slice(patch.indexOf("\n@@") + 1).split("\n").slice(1);
  if (lines.at(-1) === "") lines.pop();
  if (lines.some((line) => line.startsWith("@@") || line.startsWith("diff "))) {
    throw new Error("The Reanimated patch has more than one hunk.");
  }
  const side = (skip) =>
    lines.filter((line) => !line.startsWith(skip)).map((line) => line.slice(1)).join("\n");
  return { before: side("+"), after: side("-") };
}

/** The patched source. Returns it unchanged if it is already patched. */
export function applyHunk(source, { before, after }) {
  if (source.includes(after)) return source;
  if (source.split(before).length !== 2) {
    throw new Error("The Reanimated patch does not match the installed source.");
  }
  return source.replace(before, () => after);
}

export function installedFile() {
  const root = realpathSync(join(mobile, "node_modules/react-native-reanimated"));
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (version !== VERSION) {
    throw new Error(
      `The Reanimated patch is for ${VERSION}, and ${version} is installed. See "Reanimated is patched" in CLAUDE.md.`,
    );
  }
  return join(root, "src/hook/utils.ts");
}

export function hunk() {
  return readHunk(
    readFileSync(join(mobile, `patches/react-native-reanimated-${VERSION}.patch`), "utf8"),
  );
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = installedFile();
  const source = readFileSync(file, "utf8");
  const patched = applyHunk(source, hunk());
  if (patched !== source) {
    // Write a new file and swap it in. The installed one can be a hard link into
    // pnpm's shared store, and writing through it would change every project.
    writeFileSync(`${file}.tmp`, patched);
    renameSync(`${file}.tmp`, file);
  }
}
