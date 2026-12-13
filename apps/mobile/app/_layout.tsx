import FontAwesome from '@expo/vector-icons/FontAwesome';
import {
  DarkTheme,
  DefaultTheme,
  ThemeProvider,
  type Theme,
} from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { Stack, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import 'react-native-reanimated';
import 'react-native-gesture-handler';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import DevBanner from '@/components/DevBanner';
import PrPreviewBanner from '@/components/PrPreviewBanner';
import { LoginScreen } from '@/components/LoginScreen';
import { UndoToastProvider, useUndoToast } from '@/components/UndoToast';
import { BulkActionBar } from '@/components/BulkActionBar';
import { ProjectFormHost } from '@/components/ProjectFormSheet';
import { RootOverlayHost } from '@/components/RootOverlay';
import { GardenWidgetSnapshot } from '@/components/GardenWidgetSnapshot';
import { TaskSelectionProvider } from '@/lib/task-selection';
import { AuthProvider, useAuth } from '@/lib/auth-context';
import { queryClient } from '@/lib/query-client';
import { dropLegacySnapshots, persistOptions } from '@/lib/query-persist';
import { DebouncedPersistQueryClientProvider } from '@/lib/query-persist-provider';
import { registerUserGeofences } from '@/lib/geofencing';
import { startDigestScheduling } from '@/lib/digests';
import { startTaskReminderScheduling } from '@/lib/task-reminders';
import {
  ensureChannels,
  getNotifications,
  installNotificationHandler,
} from '@/lib/notifications';
import { routeForNotification } from '@/lib/notification-routing';
import { DARK_COLORS, LIGHT_COLORS, type AppColors } from '@/lib/theme';
import { useScheme } from '@/lib/use-theme';
import { refreshTaskWidgets, repaintQuickAddWidget } from '@/lib/widgets';
import {
  clearListShortcutMenuEntry,
  syncListShortcuts,
} from '@/lib/list-shortcuts';
import { startStatusSyncSweeps } from '@/lib/status-sync';
import { startOutboxSync } from '@/lib/outbox-sync';
import { startWatchSync } from '@/lib/wear';
import { hydrateViewModes } from '@/lib/view-mode';
import { hydrateDisplayConfigs } from '@/lib/use-display-config';
import { resetDisplayConfigCache } from '@/lib/display-config-cache';
import { setAutoSyncNotifier } from '@/lib/auto-sync-notice';
import {
  loadCompletionStreak,
  resetCompletionStreak,
} from '@/lib/completion-streak';
import { loadGarden, refreshGardenDay, resetGarden } from '@/lib/garden';
import { resetGardenWidget } from '@/lib/garden-widget';

// NOTE: the widget task handler is registered in `index.js`, the bundle entry —
// deliberately not here. The launcher's widget update runs headlessly, with no
// activity and no React tree, so a route module like this one has not been
// evaluated by then. Registering from here left the widgets blank whenever the
// app was closed. See the comment in index.js.

export {
  ErrorBoundary,
} from 'expo-router';

export const unstable_settings = {
  initialRouteName: '(tabs)',
};

/**
 * The navigation chrome follows the same colour tokens as the screens.
 *
 * The native header on a list, a project, Settings and Completed is drawn by
 * React Navigation from this theme, while every other screen draws its own
 * title bar from `lib/theme.ts`. Building the theme from the same tokens is what
 * keeps the two kinds of header the same colour in both schemes. Before dark
 * mode, this was `DefaultTheme` always, because a header that followed the
 * system turned black over a body that could not.
 */
function navigationTheme(c: AppColors): Theme {
  const base = c.scheme === 'dark' ? DarkTheme : DefaultTheme;
  return {
    ...base,
    colors: {
      ...base.colors,
      primary: c.accent,
      background: c.background,
      card: c.surface,
      text: c.text,
      border: c.border,
      notification: c.danger,
    },
  };
}

const NAV_THEMES = {
  light: navigationTheme(LIGHT_COLORS),
  dark: navigationTheme(DARK_COLORS),
} as const;

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [loaded, error] = useFonts({
    SpaceMono: require('../assets/fonts/SpaceMono-Regular.ttf'),
    ...FontAwesome.font,
  });

  useEffect(() => {
    if (error) throw error;
  }, [error]);

  // Which half of the Agenda and Tasks tabs the app was last left on. Read
  // once, here, so it has landed before the tab bar draws its icons.
  useEffect(() => {
    hydrateViewModes();
    // Each list's saved grouping, so a view mounted after this lands draws
    // with it rather than drawing the defaults and regrouping a moment later.
    void hydrateDisplayConfigs();
  }, []);

  // One-time cleanup of pre-v2 cache snapshots, which could hold a Map
  // serialized to `{}`. See `UNPERSISTED_KEY_PREFIXES`.
  useEffect(() => {
    dropLegacySnapshots();
  }, []);

  useEffect(() => {
    if (loaded) {
      SplashScreen.hideAsync();
    }
  }, [loaded]);

  if (!loaded) {
    return null;
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      {/* Restores the last-seen task lists from AsyncStorage before the first
          frame, so launch opens on yesterday's rows instead of on an empty
          screen. Anything older than a day is dropped rather than shown — see
          lib/query-persist.ts. Saved once the cache goes quiet, and on going to
          the background — see lib/persist-scheduler.ts. */}
      <DebouncedPersistQueryClientProvider
        client={queryClient}
        persistOptions={persistOptions}
      >
        <AuthProvider>
          <UndoToastProvider>
            <TaskSelectionProvider>
              <RootLayoutNav />
            </TaskSelectionProvider>
          </UndoToastProvider>
        </AuthProvider>
      </DebouncedPersistQueryClientProvider>
    </GestureHandlerRootView>
  );
}

function RootLayoutNav() {
  // `session` says who is signed in and `live` says whether a request can be
  // answered. They differ while an expired token cannot be refreshed, on an
  // offline start or with the app already open: the person is signed in, so
  // nothing of theirs is cleared, and the effects below that read or write wait
  // until the token is refreshed. So an effect that clears something depends on
  // `userId` alone. See lib/account.ts.
  const { session, loading, live } = useAuth();
  const userId = session?.user.id;
  const APP_THEME = NAV_THEMES[useScheme()];
  const router = useRouter();
  // Point `lib/`'s automatic-change notices at the live toast. `show` is
  // stable (see `UndoToastProvider`), so this installs once.
  const { show: showToast } = useUndoToast();
  useEffect(
    () => setAutoSyncNotifier((message) => showToast({ message })),
    [showToast]
  );

  // Re-register geofences whenever the user signs in. Silent by design: this
  // never prompts for location, it only re-arms regions for users who already
  // have saved locations and have already granted access.
  useEffect(() => {
    if (live && Platform.OS !== 'web') {
      registerUserGeofences().catch(() => {
        // ignore — user may have denied permissions
      });
    }
  }, [userId, live]);

  // Refresh home-screen widgets on launch and on sign-in/out, so they reflect
  // current state (and the signed-out placeholder) without waiting for their
  // ~30-minute update tick. No-op off Android / in Expo Go.
  useEffect(() => {
    if (!loading) refreshTaskWidgets();
  }, [loading, userId, live]);

  // Repaint the static Quick Add tile once per launch. It has
  // `updatePeriodMillis: 0`, so if its one render ever failed — an OS-killed
  // headless task, a launcher that added it before the app was installed
  // properly — nothing would ever redraw it and it would sit invisible forever.
  // Opening the app heals it.
  useEffect(() => {
    void repaintQuickAddWidget();
  }, []);

  // Bring the launcher's list quick action in line on launch and on every
  // sign-in, so a list renamed or deleted on the laptop is not still being
  // offered by the phone's app icon.
  //
  // Signing out only clears the long-press menu entry. A pinned list icon
  // belongs to the launcher and outlives the account that made it; tapping one
  // while signed out opens the app on the login screen, which is the right
  // answer, and disabling it would leave a dead icon after the next sign-in.
  // The display configs held in memory belong to the account that used them.
  useEffect(() => {
    if (!loading && !userId) resetDisplayConfigCache();
  }, [loading, userId]);

  useEffect(() => {
    if (loading) return;
    if (!userId) {
      void clearListShortcutMenuEntry();
      return;
    }
    if (live) void syncListShortcuts();
  }, [loading, userId, live]);

  // Read the recent completion history once per signed-in session, so a row
  // can answer "does ticking this off keep my streak alive?" on the frame of
  // the tap rather than after a round-trip. Cleared when the account changes —
  // the next user must not inherit the last one's streak — and kept while a
  // token waits to be refreshed.
  useEffect(() => resetCompletionStreak, [userId]);
  useEffect(() => {
    if (live) void loadCompletionStreak();
  }, [userId, live]);

  // The garden grows from the days worked, read once per signed-in session
  // and again on every return to the app: the day may have changed while it
  // was in the background, and a wilt is measured in days. Cleared when the
  // account changes, so the next one never sees this one's garden, and kept on
  // screen while a token waits to be refreshed.
  useEffect(() => resetGarden, [userId]);
  useEffect(() => {
    if (live) void loadGarden();
  }, [userId, live]);
  useEffect(() => {
    if (!userId) return;
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') refreshGardenDay();
    });
    return () => sub.remove();
  }, [userId]);

  // The Garden widget's picture belongs to the account that drew it, so a
  // sign-out clears it. Gated on `loading`, like the display-config reset
  // above: at launch the session is briefly null while it is read back, and
  // clearing then would blank the widget on every cold start.
  useEffect(() => {
    if (!loading && !userId) void resetGardenWidget();
  }, [loading, userId]);

  // Send the writes made with no network (lib/outbox.ts) once the phone is
  // back online. It starts before `live`, so a write queued from an offline
  // start is drawn in the lists, and starts again on `live`, so the queue goes
  // out as soon as the token is refreshed rather than at the next retry.
  //
  // Signing out does not clear the queue. Every entry names its account, and
  // only that account sends or sees it.
  useEffect(() => {
    if (!userId) return;
    return startOutboxSync();
  }, [userId, live]);

  // Catch tasks whose scheduled day arrived while the app was closed. No-op
  // unless the user has switched the rule on, and only ever once per day.
  useEffect(() => {
    if (!live) return;
    return startStatusSyncSweeps();
  }, [userId, live]);

  // Hand a paired watch a fresh snapshot and a fresh access token, now and on
  // every return to the foreground.
  //
  // Deliberately **not** gated on there being a session, unlike the effects
  // around it. Signing out is exactly when the watch has to hear from us: it is
  // holding a task list and a token, and nothing else would take them back.
  // `syncWatchNow` reads the session itself and clears when there isn't one.
  // It runs again on `live`, so the watch gets the token as soon as it is
  // refreshed.
  useEffect(() => {
    return startWatchSync();
  }, [userId, live]);

  // Arm the daily/weekly digests, and re-arm on every return to the
  // foreground. A local notification's text is frozen when it's scheduled, so
  // the re-arm is what keeps tomorrow's digest describing tomorrow's list
  // rather than the one that was there when the app was last opened. No-op
  // unless the user switched a digest on. See lib/digest-plan.ts.
  useEffect(() => {
    if (!live) return;
    return startDigestScheduling();
  }, [userId, live]);

  // Arm the per-task reminders, on the same trigger and for the same reason.
  // This is only half their re-arm story: a reminder is armed against one
  // specific task at one specific instant, so `invalidateTasks()` re-arms too
  // (debounced), which is what catches a task created or re-dated while the
  // app is open. No-op unless the user switched reminders on. See
  // lib/task-reminder-plan.ts.
  useEffect(() => {
    if (!live) return;
    return startTaskReminderScheduling();
  }, [userId, live]);

  // Show notifications that fire while the app is on screen, and make sure the
  // Android channels exist.
  //
  // Once per launch, and here rather than at module scope in the background
  // task: both are concerns of a *running* app, and doing them at bundle
  // evaluation would load expo-notifications on every headless cold start too.
  // Without the handler, a notification arriving while DoDone is open is
  // swallowed — which is exactly the case when you walk into the shop holding
  // the phone. Channels are re-asserted on every launch so a user who granted
  // permission in an older build (before a channel existed, or before it had
  // the right importance) still ends up with a correctly configured one.
  useEffect(() => {
    installNotificationHandler();
    void ensureChannels();
  }, []);

  // Where a tapped notification lands.
  //
  // Without this the app opens on whatever screen it was last showing, which
  // throws away the one thing the notification was carrying — most obviously
  // for a location reminder, whose body *is* a task title. Registered here
  // rather than in the geofence task because responding to a tap needs the
  // router, which needs the React tree the background task doesn't have.
  const signedIn = Boolean(session);
  useEffect(() => {
    const N = getNotifications();
    if (!N) return;
    const sub = N.addNotificationResponseReceivedListener(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (response: any) => {
        // There is no navigator to route with while signed out — see below —
        // and the task the notification names isn't readable either. Landing
        // on the login screen is already the right answer.
        if (!signedIn) return;
        const path = routeForNotification(
          response?.notification?.request?.content?.data
        );
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if (path) router.push(path as any);
      }
    );
    return () => sub.remove();
  }, [router, signedIn]);

  // Signed out: the login screen *is* the app, rendered in place of the
  // navigator rather than pushed onto it.
  //
  // This used to be a `router.replace('/(auth)/login')` from an effect, which
  // meant a signed-out launch rendered the tab bar, then navigated away from
  // it. Android pins its autofill view structure to the screen that was up
  // when the session started and a native-stack navigation never tells it
  // otherwise, so 1Password and Gboard saw no fields and offered nothing on
  // either input. The reasoning, and why there is no JS-level way to reset
  // that structure, is written out in components/LoginScreen.tsx.
  //
  // Rendering it here also unmounts the whole navigator while signed out, so
  // the previous account's screens and their queries go with it — which the
  // replace happened to do too, and which a login screen layered *over* the
  // navigator would not.
  //
  // After every hook above, so the hook order is the same either way.
  if (!loading && !session) {
    return (
      <ThemeProvider value={APP_THEME}>
        <StatusBar style="auto" />
        <LoginScreen />
        <DevBanner />
      </ThemeProvider>
    );
  }

  return (
    <ThemeProvider value={APP_THEME}>
      {/* Dark icons on a light screen and light icons on a dark one. */}
      <StatusBar style="auto" />
      <Stack>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="modal" options={{ presentation: 'modal' }} />
        <Stack.Screen name="completed" options={{ title: 'Completed' }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
        <Stack.Screen name="locations" options={{ title: 'Saved places' }} />
        <Stack.Screen
          name="calendars"
          options={{ title: 'Calendars to show' }}
        />
        <Stack.Screen
          name="google-calendar"
          options={{ title: 'Google Calendar' }}
        />
        <Stack.Screen
          name="status-sync"
          options={{ title: 'Status and schedule' }}
        />
        <Stack.Screen name="notifications" options={{ title: 'Notifications' }} />
        <Stack.Screen name="search" options={{ headerShown: false }} />
        <Stack.Screen
          name="preview-pr"
          options={{ title: 'Preview a pull request' }}
        />
        {/* Both render nothing and redirect to the Agenda tab. Pushed with the
            default animation, an open app slid a blank page in before the
            redirect replaced it. Widgets and shortcuts no longer reach these
            at all (`app/+native-intent.tsx`); a notification tap still does. */}
        <Stack.Screen
          name="today"
          options={{ headerShown: false, animation: 'none' }}
        />
        <Stack.Screen
          name="upcoming"
          options={{ headerShown: false, animation: 'none' }}
        />
        <Stack.Screen
          name="quick-add"
          options={{
            presentation: 'transparentModal',
            headerShown: false,
            animation: 'fade',
          }}
        />
        <Stack.Screen
          name="task/[id]"
          options={{
            presentation: 'transparentModal',
            headerShown: false,
            animation: 'fade',
          }}
        />
      </Stack>
      <DevBanner />
      {/* Says which pull request this install is running, while one is. See
          app/preview-pr.tsx. */}
      <PrPreviewBanner />
      {/* Global overlay: docks over the tab bar whenever rows are multi-selected. */}
      <BulkActionBar />
      {/* Sheets that a screen renders but that have to be drawn in the
          activity's window to see the keyboard on Android: the task editor
          and its location sheet. See components/RootOverlay.tsx. */}
      <RootOverlayHost />
      {/* The new / edit project and list form. Drawn here rather than in a
          Modal so it is in the window the keyboard tracking can see. See
          components/ProjectFormSheet.tsx. */}
      <ProjectFormHost />
      {/* Keeps the Garden widget's picture current. Android only: only
          Android has the widget. Renders nothing until there is one. */}
      {Platform.OS === 'android' ? <GardenWidgetSnapshot /> : null}
    </ThemeProvider>
  );
}
