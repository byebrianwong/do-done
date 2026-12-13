// Native settings for the APK the emulator tests run. Never for a real build.
//
// Android refuses plain http in a release build. The tests talk to a local
// Supabase stack at http://10.0.2.2, which is how an emulator reaches the
// machine it runs on, so this one build has to allow it.
//
// app.config.ts adds this plugin only when DODONE_E2E=1. e2e/build-apk.mjs sets
// that; no EAS profile does, and withE2EBuild.test.ts checks both.
const { withAndroidManifest, AndroidConfig } = require("expo/config-plugins");

module.exports = function withE2EBuild(config) {
  return withAndroidManifest(config, (mod) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    app.$["android:usesCleartextTraffic"] = "true";
    return mod;
  });
};
