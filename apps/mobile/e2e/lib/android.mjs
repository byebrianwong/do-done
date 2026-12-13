// Finding the Android SDK and the one emulator the tests may use.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const mobileRoot = resolve(fileURLToPath(import.meta.url), "../../..");

// Homebrew's Java is not on the PATH unless you put it there.
const brewJava = "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home";
if (!process.env.JAVA_HOME && existsSync(brewJava)) process.env.JAVA_HOME = brewJava;
if (process.env.JAVA_HOME) process.env.PATH = `${process.env.JAVA_HOME}/bin:${process.env.PATH}`;

const found = [
  process.env.ANDROID_HOME,
  process.env.ANDROID_SDK_ROOT,
  "/opt/homebrew/share/android-commandlinetools",
].find((path) => path && existsSync(path));
if (!found) throw new Error("No Android SDK found. Set ANDROID_HOME.");
export const androidHome = found;

const versions = readdirSync(join(androidHome, "build-tools"))
  .filter((name) => /^\d+\.\d+\.\d+$/.test(name))
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
export const buildTools = join(androidHome, "build-tools", versions.at(-1));

const adbPath = join(androidHome, "platform-tools/adb");

/**
 * The emulator to test on. Never a phone: every flow clears the app's data, and
 * the app under test has the same id as the one you use.
 */
export function pickEmulator() {
  const attached = execFileSync(adbPath, ["devices"], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.endsWith("\tdevice"))
    .map((line) => line.split("\t")[0]);
  const wanted = process.env.ANDROID_SERIAL;
  const emulators = attached.filter((serial) => serial.startsWith("emulator-"));
  if (wanted) {
    if (!emulators.includes(wanted)) throw new Error(`${wanted} is not a running emulator.`);
    return wanted;
  }
  if (emulators.length !== 1) {
    throw new Error(
      emulators.length === 0
        ? "No emulator is running. See apps/mobile/e2e/README.md."
        : `Several emulators are running (${emulators.join(", ")}). Set ANDROID_SERIAL.`,
    );
  }
  return emulators[0];
}

export function adb(serial, ...args) {
  return execFileSync(adbPath, ["-s", serial, ...args], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
}
