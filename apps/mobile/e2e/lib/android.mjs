// Finding the Android SDK and the one emulator the tests may use.
import { execFile, execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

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

/** Different after every restart of the phone, and the same until then. */
export function bootId(serial) {
  return adb(serial, "shell", "cat", "/proc/sys/kernel/random/boot_id").trim();
}

/** Waits until the phone has started and can install apps. */
export async function waitForBoot(serial) {
  for (const deadline = Date.now() + 180_000; Date.now() < deadline; await setTimeout(2_000)) {
    try {
      const booted = adb(serial, "shell", "getprop", "sys.boot_completed").trim() === "1";
      if (booted && adb(serial, "shell", "pm", "path", "android").startsWith("package:")) return;
    } catch {
      // Not reachable yet.
    }
  }
  throw new Error("The emulator did not start.");
}

/**
 * A slow emulator's home screen can stop responding while it starts, and the
 * dialog saying so covers the app for the whole run.
 *
 * This hides our own crash dialogs too. run.mjs reads the log for those.
 */
export function hideErrorDialogs(serial) {
  adb(serial, "shell", "settings", "put", "global", "hide_error_dialogs", "1");
  // The setting does not close a dialog that is already up. Stopping the app it
  // is about does.
  const windows = adb(serial, "shell", "dumpsys", "window", "windows");
  for (const [, app] of windows.matchAll(/Application Not Responding: ([\w.]+)/g)) {
    adb(serial, "shell", "am", "force-stop", app);
  }
}

/**
 * Touches sent straight to the emulator, for a step Maestro is too slow for. It
 * reads the whole screen around each action, which takes seconds while anything
 * is moving. Positions are percentages of the screen.
 */
export function phone(serial) {
  const shell = (command) => promisify(execFile)(adbPath, ["-s", serial, "shell", command]);
  const size = async () => (await shell("wm size")).stdout.match(/(\d+)x(\d+)/).slice(1).map(Number);
  const pixels = ([x, y], [width, height]) => `${Math.round((width * x) / 100)} ${Math.round((height * y) / 100)}`;
  return {
    async tap(at) {
      await shell(`input tap ${pixels(at, await size())}`);
    },
    /**
     * 250ms. The app picks a row up after a 300ms hold, and on a busy emulator
     * the start of a slower swipe can pass for one.
     */
    async swipe(from, to) {
      const screen = await size();
      await shell(`input swipe ${pixels(from, screen)} ${pixels(to, screen)} 250`);
    },
  };
}
