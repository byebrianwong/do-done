import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  StyleSheet,
  Alert,
  ActivityIndicator,
  Switch,
  Linking,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { useRouter } from 'expo-router';
import {
  describeNotificationSchedule,
  parseNotificationSettings,
} from '@do-done/shared';
import { getUserPrefsApi, supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth-context';
import { queryClient } from '@/lib/query-client';
import {
  CalendarNotConnectedError,
  calendarKeys,
  useCalendarList,
} from '@/lib/calendar-queries';
import { describeNoUpdate } from '@/lib/update-check';
import { canPreviewPullRequests, prFromChannel } from '@/lib/pr-preview';
import { hasWatchApp } from '@/modules/dodone-wear';
import { makeStyles, useColors } from '@/lib/use-theme';

interface SettingsRowProps {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  value?: string;
  onPress?: () => void;
}

/**
 * A row's value goes *under* its label, never beside it.
 *
 * A value here is a sentence rather than a word — the notifications row says
 * "Task reminders · Daily at 8:00 AM · Mondays at 8:00 AM" — and there is no
 * width left for one beside a 16px label. Laid out as a trailing sibling it
 * took its full intrinsic width, because React Native defaults `flexShrink` to
 * 0, and squeezed the label to one character per line.
 *
 * Capping the value and truncating it was the other option. It reads worse: the
 * summary exists so the state is legible without opening the screen, and a
 * summary cut off after its first clause states less than no summary at all.
 */
function SettingsRow({ icon, label, value, onPress }: SettingsRowProps) {
  const styles = useStyles();
  const c = useColors();
  return (
    <Pressable
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      onPress={onPress}
    >
      <Ionicons name={icon} size={20} color={c.textMuted} style={styles.rowIcon} />
      <View style={styles.rowText}>
        <Text style={styles.rowLabel}>{label}</Text>
        {value ? <Text style={styles.rowValue}>{value}</Text> : null}
      </View>
      <Ionicons name="chevron-forward" size={18} color={c.borderStrong} />
    </Pressable>
  );
}

/**
 * A read-only info row (no tap target / chevron).
 *
 * Its value stays beside the label, because these are short facts — a version,
 * a channel, a date — and a key read against its value is what they are for.
 * The 55% cap is what keeps them from collapsing the label the way the row
 * above did.
 */
function InfoRow({ icon, label, value }: Omit<SettingsRowProps, 'onPress'>) {
  const styles = useStyles();
  const c = useColors();
  return (
    <View style={styles.row}>
      <Ionicons name={icon} size={20} color={c.textMuted} style={styles.rowIcon} />
      <View style={styles.rowText}>
        <Text style={styles.rowLabel}>{label}</Text>
      </View>
      <Text style={styles.rowValueStrong} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

export default function SettingsScreen() {
  const styles = useStyles();
  const c = useColors();
  const { session } = useAuth();
  const router = useRouter();
  const [checking, setChecking] = useState(false);

  // null = loading the preference row; 'error' = load failed (shows a retry).
  const [showEvents, setShowEvents] = useState<boolean | 'error' | null>(null);
  // The digest schedule, shown on the Notifications row so the state is legible
  // without opening it. Null while loading or unreadable — the row just drops
  // its value rather than claiming "Off" for a preference it couldn't read.
  const [digestSummary, setDigestSummary] = useState<string | null>(null);
  /**
   * Whether a paired watch is running DoDone. Null while we ask.
   *
   * This row exists because every way the watch can fail is silent: an empty
   * list on a wrist looks exactly like a clear day, and there is nowhere on the
   * watch to distinguish "not paired" from "nothing to do". The phone is the
   * only surface that can tell the difference, so it says so.
   */
  const [watchPaired, setWatchPaired] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    void hasWatchApp().then((paired) => {
      if (!cancelled) setWatchPaired(paired);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const api = await getUserPrefsApi();
        const { data, error } = await api.get();
        if (cancelled) return;
        // Don't show a value we can't back up — surface a retry instead.
        if (error) setShowEvents('error');
        else {
          setShowEvents(data?.show_calendar_events ?? true);
          setDigestSummary(
            describeNotificationSchedule(parseNotificationSettings(data))
          );
        }
      } catch {
        if (!cancelled) setShowEvents('error');
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  async function retryLoadShowEvents() {
    setShowEvents(null);
    try {
      const api = await getUserPrefsApi();
      const { data, error } = await api.get();
      if (error) throw error;
      setShowEvents(data?.show_calendar_events ?? true);
    } catch {
      setShowEvents('error');
    }
  }

  async function toggleShowEvents(next: boolean) {
    const prev = showEvents; // roll back to what we showed, not just !next
    setShowEvents(next); // optimistic
    try {
      const api = await getUserPrefsApi();
      const { error } = await api.updateShowCalendarEvents(next);
      if (error) throw error;
      // Event lists gate on this pref server-side — refetch them.
      void queryClient.invalidateQueries({ queryKey: calendarKeys.all });
    } catch {
      setShowEvents(prev);
      Alert.alert('Could not save', 'Check your connection and try again.');
    }
  }

  // The connection state, for the Google Calendar row. Nothing is shown
  // while it loads or when it could not be read, rather than a guess.
  const calendarList = useCalendarList();
  const calendarStatus =
    calendarList.error instanceof CalendarNotConnectedError
      ? 'Not connected'
      : calendarList.data
        ? 'Connected'
        : undefined;

  const version = Constants.expoConfig?.version ?? '1.0.0';
  const sha =
    (Constants.expoConfig?.extra?.git as { sha?: string } | undefined)?.sha ??
    'dev';

  // Live info about the currently-running JS bundle (embedded vs OTA update).
  const { currentlyRunning } = Updates.useUpdates();
  const onOta = Updates.isEnabled && !currentlyRunning.isEmbeddedLaunch;
  const sourceLabel = !Updates.isEnabled
    ? 'Dev (updates off)'
    : onOta
      ? 'OTA update'
      : 'Built-in build';
  const updatedAt = currentlyRunning.createdAt
    ? currentlyRunning.createdAt.toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : '—';
  const channel = currentlyRunning.channel ?? Updates.channel ?? '—';
  const previewingPr = prFromChannel(Updates.channel);

  async function checkForUpdates() {
    if (!Updates.isEnabled) {
      Alert.alert(
        'Updates disabled',
        'Over-the-air updates only run in a release build, not in development.'
      );
      return;
    }
    setChecking(true);
    try {
      const result = await Updates.checkForUpdateAsync();
      if (result.isAvailable) {
        await Updates.fetchUpdateAsync();
        Alert.alert(
          'Update downloaded',
          'A newer version is ready. Restart to apply it now?',
          [
            { text: 'Later', style: 'cancel' },
            { text: 'Restart', onPress: () => Updates.reloadAsync() },
          ]
        );
      } else {
        // Not every "no update" means you have the latest — see describeNoUpdate.
        const { title, body } = describeNoUpdate(result.reason, channel);
        Alert.alert(title, body);
      }
    } catch (e) {
      Alert.alert(
        'Check failed',
        e instanceof Error ? e.message : 'Could not check for updates.'
      );
    } finally {
      setChecking(false);
    }
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {session?.user && (
        <View style={styles.userCard}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>
              {(session.user.email?.[0] ?? '?').toUpperCase()}
            </Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.userEmail}>{session.user.email}</Text>
            <Text style={styles.userId} numberOfLines={1}>
              Signed in
            </Text>
          </View>
        </View>
      )}

      <Text style={styles.sectionHeader}>Tasks</Text>
      <View style={styles.section}>
        <SettingsRow
          icon="pricetags-outline"
          label="Tags"
          onPress={() => router.push('/tags' as never)}
        />
        <SettingsRow
          icon="checkmark-done-circle-outline"
          label="Completed tasks"
          onPress={() => router.push('/completed' as never)}
        />
        <SettingsRow
          icon="location-outline"
          label="Saved places"
          onPress={() => router.push('/locations' as never)}
        />
        <SettingsRow
          icon="sync-outline"
          label="Status and schedule"
          onPress={() => router.push('/status-sync' as never)}
        />
      </View>

      <Text style={styles.sectionHeader}>Notifications</Text>
      <View style={styles.section}>
        <SettingsRow
          icon="notifications-outline"
          label="Digests and reminders"
          value={digestSummary ?? undefined}
          onPress={() => router.push('/notifications' as never)}
        />
      </View>

      <Text style={styles.sectionHeader}>Calendar integration</Text>
      <View style={styles.section}>
        <SettingsRow
          icon="calendar-outline"
          label="Google Calendar"
          value={calendarStatus}
          onPress={() => router.push('/google-calendar' as never)}
        />
        <View style={styles.row}>
          <Ionicons
            name="today-outline"
            size={20}
            color={c.textMuted}
            style={styles.rowIcon}
          />
          <View style={styles.rowText}>
            <Text style={styles.rowLabel}>Show calendar events</Text>
          </View>
          {showEvents === null ? (
            <ActivityIndicator size="small" color={c.textFaint} />
          ) : showEvents === 'error' ? (
            <Pressable onPress={() => void retryLoadShowEvents()} hitSlop={8}>
              <Text style={styles.retryText}>Retry</Text>
            </Pressable>
          ) : (
            <Switch
              value={showEvents}
              onValueChange={(v) => {
                void toggleShowEvents(v);
              }}
              trackColor={{ false: c.borderStrong, true: c.accentFill }}
            />
          )}
        </View>
        {/* Only meaningful while events are being shown — hidden otherwise,
            matching the web settings page. */}
        {showEvents === true && (
          <SettingsRow
            icon="list-outline"
            label="Calendars to show"
            onPress={() => router.push('/calendars')}
          />
        )}
      </View>

      <Text style={styles.sectionHeader}>App version</Text>
      <View style={styles.section}>
        <InfoRow
          icon="information-circle-outline"
          label="Version"
          value={`${version} (${sha})`}
        />
        <InfoRow icon="git-branch-outline" label="Channel" value={channel} />
        <InfoRow
          icon={onOta ? 'cloud-done-outline' : 'phone-portrait-outline'}
          label="Running"
          value={sourceLabel}
        />
        <InfoRow icon="time-outline" label="Last updated" value={updatedAt} />
        {/*
          Deliberately three states, not two. "Checking…" is not the same answer
          as "Not connected", and showing the latter while the capability query
          is still out would tell a user with a perfectly good watch to go and
          reinstall it.
        */}
        <InfoRow
          icon="watch-outline"
          label="Watch"
          value={
            watchPaired === null
              ? 'Checking…'
              : watchPaired
                ? 'Connected'
                : 'Not connected'
          }
        />
      </View>

      <Pressable
        style={({ pressed }) => [
          styles.updateButton,
          pressed && styles.updateButtonPressed,
        ]}
        onPress={checkForUpdates}
        disabled={checking}
      >
        {checking ? (
          <ActivityIndicator color={c.accent} />
        ) : (
          <Text style={styles.updateText}>Check for updates</Text>
        )}
      </Pressable>
      <Text style={styles.updateHint}>
        New versions ship automatically — fully close and reopen the app to pick
        them up, or tap above to check now.
      </Text>

      {/* Loads a pull request's build on this phone. Hidden on a store build:
          see `canPreviewPullRequests`. */}
      {canPreviewPullRequests({
        updatesEnabled: Updates.isEnabled,
        isDev: __DEV__,
        channel: Updates.channel,
      }) ? (
        <View style={[styles.section, styles.previewSection]}>
          <SettingsRow
            icon="git-pull-request-outline"
            label="Preview a pull request"
            value={
              previewingPr === null
                ? 'Try a change on this phone before it is merged'
                : `PR #${previewingPr} is loaded`
            }
            onPress={() => router.push('/preview-pr' as never)}
          />
        </View>
      ) : null}

      <Pressable
        style={({ pressed }) => [
          styles.signoutButton,
          pressed && styles.signoutButtonPressed,
        ]}
        // Back to the tab root *before* signing out. Being signed out
        // unmounts the whole navigator (see app/_layout.tsx), and whatever
        // route was last on screen is where it remounts on the next sign-in —
        // which would otherwise drop the next person straight into this
        // screen.
        onPress={() => {
          router.replace('/(tabs)');
          // Sign out of this phone only. The default scope is 'global',
          // which revokes every session the person has. This Supabase
          // project is shared with the pantry app, and so are its users, so
          // a global sign-out here would also sign them out of the pantry
          // app and out of DoDone on the web.
          void supabase.auth.signOut({ scope: 'local' });
        }}
      >
        <Text style={styles.signoutText}>Sign out</Text>
      </Pressable>

      {/*
        Links to the author's site and GitHub profile. Small and last, so it
        does not compete with the settings above. Web's Settings page carries
        the same two links. Linking is core React Native, so this ships over
        OTA.
      */}
      <View style={styles.credit}>
        <Pressable
          onPress={() => void Linking.openURL('https://byebrianwong.com')}
          hitSlop={8}
          accessibilityRole="link"
        >
          <Text style={styles.creditLink}>byebrianwong.com</Text>
        </Pressable>
        <Text style={styles.creditLink} accessibilityElementsHidden>
          ·
        </Text>
        <Pressable
          onPress={() =>
            void Linking.openURL('https://github.com/byebrianwong')
          }
          hitSlop={8}
          accessibilityRole="link"
        >
          <Text style={styles.creditLink}>GitHub @byebrianwong</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const useStyles = makeStyles((c) => ({
  container: {
    flex: 1,
    backgroundColor: c.background,
  },
  content: {
    paddingBottom: 40,
  },
  // Sentence case in the title colour, matching `sectionHeaderStyles` on every
  // list screen. Uppercase 13px grey was quieter than the 16px near-black rows
  // it named, so the eye read the rows and skipped the thing grouping them.
  sectionHeader: {
    fontSize: 14,
    fontWeight: '600',
    color: c.text,
    letterSpacing: -0.1,
    marginTop: 24,
    marginBottom: 8,
    marginHorizontal: 16,
  },
  section: {
    backgroundColor: c.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
  },
  rowPressed: {
    backgroundColor: c.surfaceMuted,
  },
  rowIcon: {
    marginRight: 12,
  },
  // The label column. It is what fills the row, so `rowLabel` must not also
  // set `flex: 1`: this is a column container, where that means a flex basis of
  // 0 on the *vertical* axis and collapses the text to height 0.
  rowText: {
    flex: 1,
    gap: 2,
    marginRight: 8,
  },
  rowLabel: {
    fontSize: 16,
    color: c.text,
  },
  // neutral-500, not the neutral-400 this was: at 2.5:1 on white that failed
  // contrast while it was decoration beside the label, and it is now the only
  // place the schedule is stated.
  rowValue: {
    fontSize: 13,
    lineHeight: 18,
    color: c.textMuted,
  },
  rowValueStrong: {
    fontSize: 14,
    color: c.textMuted,
    maxWidth: '55%',
  },
  retryText: {
    fontSize: 14,
    color: c.accent,
    fontWeight: '600',
  },
  userCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: c.surface,
    marginHorizontal: 16,
    marginTop: 24,
    padding: 16,
    borderRadius: 12,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: c.accentFill,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  avatarText: {
    color: c.onAccent,
    fontSize: 18,
    fontWeight: '700',
  },
  userEmail: {
    fontSize: 15,
    fontWeight: '600',
    color: c.text,
  },
  userId: {
    fontSize: 12,
    color: c.textFaint,
    marginTop: 2,
  },
  updateButton: {
    backgroundColor: c.surface,
    marginHorizontal: 16,
    marginTop: 16,
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.accentBorder,
  },
  updateButtonPressed: {
    backgroundColor: c.accentSoft,
  },
  updateText: {
    color: c.accent,
    fontSize: 15,
    fontWeight: '600',
  },
  previewSection: {
    marginTop: 24,
  },
  updateHint: {
    fontSize: 12,
    color: c.textFaint,
    marginHorizontal: 16,
    marginTop: 8,
    lineHeight: 17,
  },
  signoutButton: {
    backgroundColor: c.surface,
    marginHorizontal: 16,
    marginTop: 32,
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.dangerBorder,
  },
  signoutButtonPressed: {
    backgroundColor: c.dangerSoft,
  },
  signoutText: {
    color: c.danger,
    fontSize: 15,
    fontWeight: '600',
  },
  credit: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 32,
  },
  // `textTertiary`, not the `textMuted` used for row values: this sits on the
  // page `background` rather than a row, where gray-500 measures about 4.4:1
  // and 12px text needs 4.5:1.
  creditLink: {
    fontSize: 12,
    color: c.textTertiary,
  },
}));
