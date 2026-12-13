import type { ExpoConfig, ConfigContext } from "expo/config";
import { execSync } from "child_process";

function gitInfo() {
  try {
    return {
      branch: execSync("git rev-parse --abbrev-ref HEAD")
        .toString()
        .trim(),
      sha: execSync("git rev-parse --short HEAD").toString().trim(),
    };
  } catch {
    return { branch: "unknown", sha: "unknown" };
  }
}

// The APK the emulator tests run: plain http allowed, and no over-the-air
// updates, so the bundle under test is the only one it can load. Set by
// e2e/build-apk.mjs and by nothing else.
const isE2E = process.env.DODONE_E2E === "1";

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: "DoDone",
  slug: "do-done",
  version: "1.0.0",
  orientation: "portrait",
  icon: "./assets/images/icon.png",
  scheme: "dodone",
  // Follows the system. The screens read the scheme through lib/use-theme.ts.
  // This is the native half: the keyboard, native alerts, the status bar
  // default, and whether the OS reports dark at all. Until a build carries it,
  // iOS keeps reporting light and the app stays light. Unlike the JS half it
  // only takes effect on a fresh build.
  userInterfaceStyle: "automatic",
  newArchEnabled: true,
  runtimeVersion: {
    policy: "appVersion",
  },
  updates: {
    url: "https://u.expo.dev/e987bcc6-0e98-4b76-960c-40756e452fef",
    ...(isE2E ? { enabled: false } : {}),
  },
  splash: {
    image: "./assets/images/splash-icon.png",
    resizeMode: "contain",
    backgroundColor: "#6366f1",
  },
  ios: {
    supportsTablet: true,
    bundleIdentifier: "com.beamer408.dodone",
    // Links the app to the web login so iOS AutoFill / 1Password treat a saved
    // dodone.byebrianwong.com credential as a match for this app. The other
    // half is /.well-known/apple-app-site-association on the web app, which
    // needs APPLE_APP_ID set in the web deployment. EAS syncs the Associated
    // Domains capability onto the Apple app ID at build time.
    associatedDomains: ["webcredentials:dodone.byebrianwong.com"],
    infoPlist: {
      // Both prompts have to say that the recording is *kept*, not just heard:
      // a voice note is attached to the task alongside its transcript.
      NSMicrophoneUsageDescription:
        "Allow DoDone to record voice notes and attach them to your tasks.",
      NSSpeechRecognitionUsageDescription:
        "Allow DoDone to transcribe your voice notes into task titles and notes.",
      NSLocationWhenInUseUsageDescription:
        "Allow DoDone to remind you of tasks based on your location.",
      NSLocationAlwaysAndWhenInUseUsageDescription:
        "Allow DoDone to remind you of location-based tasks even when the app is in the background.",
    },
  },
  android: {
    package: "com.beamer408.dodone",
    adaptiveIcon: {
      foregroundImage: "./assets/images/adaptive-icon.png",
      backgroundColor: "#6366f1",
    },
    edgeToEdgeEnabled: true,
    predictiveBackGestureEnabled: false,
    permissions: [
      "android.permission.RECORD_AUDIO",
      "android.permission.ACCESS_FINE_LOCATION",
      "android.permission.ACCESS_COARSE_LOCATION",
      "android.permission.ACCESS_BACKGROUND_LOCATION",
    ],
  },
  web: {
    bundler: "metro",
    output: "static",
    favicon: "./assets/images/favicon.png",
  },
  plugins: [
    "expo-router",
    "expo-speech-recognition",
    [
      // Attaching a photo to a task. The picker itself is the only surface
      // that reaches for the library, and only when the user taps "Photo".
      "expo-image-picker",
      {
        photosPermission:
          "Allow DoDone to attach photos from your library to a task.",
        cameraPermission: "Allow DoDone to attach a photo you take to a task.",
      },
    ],
    [
      "expo-location",
      {
        locationAlwaysAndWhenInUsePermission:
          "Allow DoDone to remind you of location-based tasks.",
        isAndroidBackgroundLocationEnabled: true,
        isIosBackgroundLocationEnabled: true,
      },
    ],
    [
      // Android draws a notification's small icon as a silhouette cut from its
      // alpha channel: every opaque pixel becomes white and the colour is
      // discarded. Without this block expo-notifications falls back to the
      // launcher icon, which is opaque edge to edge, so the status bar drew a
      // plain white circle with no way to tell which app had posted.
      //
      // The source asset is therefore one white glyph on transparency, and it
      // is generated rather than drawn: `node tools/notification-icon/emit.mjs`
      // rasterises the DoDone mark from the path data in widgets/dodone-mark.ts.
      //
      // `color` is the accent Android tints the icon and the app-name line
      // with in the shade. It is only ever read on Android; iOS takes the app
      // icon and needs nothing here.
      "expo-notifications",
      {
        icon: "./assets/images/notification-icon.png",
        color: "#6366f1",
      },
    ],
    [
      "react-native-android-widget",
      {
        widgets: [
          {
            name: "QuickAdd",
            label: "DoDone — Quick Add",
            description: "Tap to quickly add a task",
            // 1x1 square (≈ one launcher cell), fixed size like Todoist's
            // add-task widget. targetCell* pins it to 1x1 on Android 12+.
            minWidth: "40dp",
            minHeight: "40dp",
            targetCellWidth: 1,
            targetCellHeight: 1,
            resizeMode: "none",
            // The tile itself, so the launcher's widget picker shows what you
            // actually get rather than the app icon.
            previewImage: "./assets/images/quick-add-preview.png",
            updatePeriodMillis: 0,
          },
          {
            name: "Today",
            label: "DoDone — Today",
            description: "Overdue + today's tasks",
            // Resizable: taller/wider shows more rows. targetCell* picks a
            // sensible default footprint on Android 12+.
            minWidth: "180dp",
            minHeight: "110dp",
            targetCellWidth: 3,
            targetCellHeight: 2,
            resizeMode: "horizontal|vertical",
            previewImage: "./assets/images/icon.png",
            updatePeriodMillis: 1800000,
          },
          {
            // A 4x1 strip for the row above the dock: one task, and the count
            // behind it. Resizable across, not down — a second line of cells
            // would just be a short Today widget.
            name: "NextUp",
            label: "DoDone — Next up",
            description: "The one task to do next",
            minWidth: "250dp",
            minHeight: "40dp",
            targetCellWidth: 4,
            targetCellHeight: 1,
            resizeMode: "horizontal",
            previewImage: "./assets/images/icon.png",
            updatePeriodMillis: 1800000,
          },
          {
            name: "Upcoming",
            label: "DoDone — Upcoming",
            description: "Tasks grouped by day",
            minWidth: "180dp",
            minHeight: "150dp",
            targetCellWidth: 3,
            targetCellHeight: 3,
            resizeMode: "horizontal|vertical",
            previewImage: "./assets/images/icon.png",
            updatePeriodMillis: 1800000,
          },
          {
            // The garden, as the last picture the app drew of it. A widget
            // can't run 3D, so the app saves a PNG while it's open and this
            // shows it. Tapping opens the full garden.
            name: "Garden",
            label: "DoDone — Garden",
            description: "Your garden, which grows on days you finish a task",
            minWidth: "180dp",
            minHeight: "110dp",
            targetCellWidth: 3,
            targetCellHeight: 2,
            resizeMode: "horizontal|vertical",
            previewImage: "./assets/images/icon.png",
            updatePeriodMillis: 0,
          },
          {
            // Everything in one list or project, picked in the widget itself.
            // The default footprint is a cell taller than Today's, because this
            // is the only widget that has to ask a question before it can
            // answer one — the picker needs room for four rows, not two.
            name: "List",
            label: "DoDone — List",
            description: "Everything in one list or project",
            minWidth: "180dp",
            minHeight: "150dp",
            targetCellWidth: 3,
            targetCellHeight: 3,
            resizeMode: "horizontal|vertical",
            previewImage: "./assets/images/icon.png",
            updatePeriodMillis: 1800000,
          },
        ],
      },
    ],
    // Translucent QuickAddActivity for the 1x1 widget (floats over the home
    // screen). See plugins/withQuickAddActivity.js.
    "./plugins/withQuickAddActivity",
    // Launcher quick actions (Add task / Search / Today / Upcoming), each
    // pinnable to the home screen as a one-cell icon. See
    // plugins/withAndroidShortcuts.js.
    "./plugins/withAndroidShortcuts",
    // The Wear OS app, its tile and its five complications. A second Android
    // application module, copied into the generated project on every prebuild
    // because `android/` is gitignored. Built by its own EAS profile — it is
    // not in the phone APK. See plugins/withWearApp.js and wear/README.md.
    "./plugins/withWearApp",
    ...(isE2E ? ["./plugins/withE2EBuild"] : []),
  ],
  experiments: {
    typedRoutes: true,
  },
  extra: {
    eas: {
      projectId: "e987bcc6-0e98-4b76-960c-40756e452fef",
    },
    git: gitInfo(),
    // Deployed DoDone web app — the mobile app calls its /api/calendar/events
    // route to show Google Calendar events. This is an override: leaving it
    // unset falls back to the production URL in lib/calendar-queries.ts, which
    // is where the reasoning is. Set it to point a build at a local web app.
    webAppUrl: process.env.EXPO_PUBLIC_WEB_APP_URL ?? null,
  },
});
