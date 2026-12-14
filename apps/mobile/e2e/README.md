# Android emulator tests

These install the real app on an Android emulator, sign in, and use it. They
catch what the node tests cannot: a title with no height, a button behind the
keyboard, a gesture that does nothing, a native crash.

[Maestro](https://maestro.mobile.dev) drives the app. CI runs them in the
`Android app` job of `.github/workflows/ci.yml`, on `main` after a merge. They
do not run on pull requests, because they take 9 to 12 minutes. To run them on a
branch, use Actions → CI → Run workflow and pick the branch.

| File | What it is |
| --- | --- |
| `flows/*.yaml` | One flow per file. Each signs in to its own new account. |
| `lib/scenarios.mjs` | The data each flow starts from, and what the database must hold afterwards. |
| `build-apk.mjs` | Builds the APK. |
| `run.mjs` | Creates the accounts, runs the flows, checks the database and the app's log, deletes the accounts. |

## Running them

You need Docker, the Supabase CLI, Java 17, the Android SDK and Maestro.

```bash
brew install openjdk@17 supabase/tap/supabase
brew install --cask android-commandlinetools
curl -fsSL "https://get.maestro.mobile.dev" | bash

export ANDROID_HOME=/opt/homebrew/share/android-commandlinetools
yes | sdkmanager --sdk_root="$ANDROID_HOME" --licenses
sdkmanager --sdk_root="$ANDROID_HOME" platform-tools emulator \
  "platforms;android-36" "build-tools;36.0.0" "system-images;android-34;google_apis;arm64-v8a"
echo no | avdmanager create avd -n dodone-e2e -k "system-images;android-34;google_apis;arm64-v8a" -d pixel_7
```

Then, with the packages built (`pnpm --filter "./packages/*" build`):

```bash
pnpm db:start
"$ANDROID_HOME/emulator/emulator" -avd dodone-e2e -no-snapshot &
cd apps/mobile
node e2e/build-apk.mjs
node e2e/run.mjs                 # or: node e2e/run.mjs shopping-list
```

Screenshots, the app's log and a JUnit report land in `e2e/results/`. On CI
they are uploaded when the job fails.

The runner only accepts an emulator, never a phone. Every flow starts by
clearing the app's data, and the app has the same id as the one you use.

## The APK

It is a release build with the JS inside it, so there is no Metro and no dev
client. It differs from a shipped build in two ways, both behind `DODONE_E2E=1`
in `app.config.ts`: it allows plain http, because the local Supabase stack has
no certificate, and over-the-air updates are off. `plugins/withE2EBuild.test.ts`
checks that no EAS profile sets that flag.

Gradle takes several minutes, so its output is kept in `e2e/build/base/` under
a key made from the native inputs. A change to JS alone builds a new bundle and
puts it into a copy of that APK.

## Adding a flow

Add `flows/<name>.yaml` and an entry with the same name in `lib/scenarios.mjs`.
The runner refuses to start if one is missing.

- **Show it failing.** Put the bug back, build, and watch the flow fail. A
  flow that passes either way checks nothing.
- **Add a `check` for anything the flow writes.** Lists change before the write
  lands, so the screen can look right after a write that never arrived.
- **Use `lib/see.yaml` for text a person has to read**, not `assertVisible`.
  Maestro counts a title squashed to no height as visible.
- **Match text in full.** Maestro reads a selector as a regular expression that
  has to match the whole text, so `"Oat milk"` does not match `"Open Oat milk"`.
- **Avoid steps on a screen that keeps moving.** Maestro reads the whole screen
  around each action, and a read takes seconds while something moves. Today's
  garden always moves, so most flows go to another tab first. For a step with a
  time limit, such as pressing Undo, write a `gesture` in `lib/scenarios.mjs`.
