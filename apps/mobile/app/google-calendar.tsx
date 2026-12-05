/**
 * Settings → Google Calendar: connect, choose the calendar synced tasks go to,
 * sync now, see when it last synced, and disconnect.
 *
 * This used to be web-only, and the Settings row said so. Every action here
 * goes through the web app (`lib/calendar-actions.ts`), because Google needs
 * secrets that stay on the server. Which calendars' events are *shown* is a
 * separate choice, on the "Calendars to show" screen, as on web.
 */
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import {
  CalendarNotConnectedError,
  useCalendarList,
} from '@/lib/calendar-queries';
import {
  connectGoogleCalendar,
  disconnectCalendar,
  selectSyncCalendar,
  syncCalendarNow,
} from '@/lib/calendar-actions';

/** "Dec 5, 9:41 AM" — the date matters, since a sync can be days old. */
function formatSyncedAt(iso: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Never';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export default function GoogleCalendarScreen() {
  const { data, isLoading, error, refetch, isRefetching } = useCalendarList();
  const [busy, setBusy] = useState<
    null | 'connect' | 'sync' | 'select' | 'disconnect'
  >(null);
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'bad' } | null>(
    null
  );

  const notConnected = error instanceof CalendarNotConnectedError;
  const writable = (data?.calendars ?? []).filter((c) => c.canWrite);

  async function connect() {
    setBusy('connect');
    setNotice(null);
    const outcome = await connectGoogleCalendar();
    setBusy(null);
    if (outcome.kind === 'connected') {
      setNotice({ text: 'Connected to Google Calendar.', tone: 'ok' });
      void refetch();
    } else if (outcome.kind === 'failed') {
      setNotice({ text: outcome.message, tone: 'bad' });
    }
  }

  async function sync() {
    setBusy('sync');
    setNotice(null);
    try {
      const res = await syncCalendarNow();
      setNotice({
        text:
          `Sent ${res.pushed}, received ${res.pulled}` +
          (res.errors.length ? ` · ${res.errors.length} failed` : ''),
        tone: res.errors.length ? 'bad' : 'ok',
      });
    } catch (e) {
      setNotice({
        text: e instanceof Error ? e.message : 'Sync failed.',
        tone: 'bad',
      });
    } finally {
      setBusy(null);
    }
  }

  function pickCalendar(id: string, summary: string) {
    if (!data || id === data.selected) return;
    const from = data.calendars.find((c) => c.id === data.selected)?.summary;
    Alert.alert(
      `Sync to ${summary}?`,
      `Your scheduled tasks will be added to ${summary}.` +
        (from ? ` Events already on ${from} stay there.` : ''),
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Switch',
          onPress: async () => {
            setBusy('select');
            setNotice(null);
            try {
              await selectSyncCalendar(id, summary);
              setNotice({ text: `Syncing tasks to ${summary}.`, tone: 'ok' });
            } catch (e) {
              setNotice({
                text: e instanceof Error ? e.message : "Couldn't switch calendars.",
                tone: 'bad',
              });
            } finally {
              setBusy(null);
            }
          },
        },
      ]
    );
  }

  function confirmDisconnect() {
    Alert.alert(
      'Disconnect Google Calendar?',
      'Tasks stop syncing and calendar events leave Today and Upcoming. Events already in Google stay there.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Disconnect',
          style: 'destructive',
          onPress: async () => {
            setBusy('disconnect');
            setNotice(null);
            try {
              await disconnectCalendar();
              setNotice({ text: 'Disconnected.', tone: 'ok' });
            } catch (e) {
              setNotice({
                text: e instanceof Error ? e.message : "Couldn't disconnect.",
                tone: 'bad',
              });
            } finally {
              setBusy(null);
            }
          },
        },
      ]
    );
  }

  const noticeView = notice ? (
    <Text style={[styles.notice, notice.tone === 'bad' && styles.noticeBad]}>
      {notice.text}
    </Text>
  ) : null;

  return (
    <>
      <Stack.Screen options={{ title: 'Google Calendar' }} />
      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        {notConnected ? (
          <View style={styles.centered}>
            <Ionicons name="calendar-outline" size={40} color="#d1d5db" />
            <Text style={styles.title}>Connect Google Calendar</Text>
            <Text style={styles.body}>
              Scheduled tasks appear on your calendar, edits in Google come back
              to DoDone, and your events show up in Today and Upcoming.
            </Text>
            <Pressable
              onPress={() => void connect()}
              disabled={busy !== null}
              style={({ pressed }) => [
                styles.primaryBtn,
                pressed && styles.primaryBtnPressed,
                busy !== null && styles.disabled,
              ]}
              accessibilityRole="button"
            >
              {busy === 'connect' ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.primaryBtnText}>Connect</Text>
              )}
            </Pressable>
            {noticeView}
          </View>
        ) : isLoading ? (
          <View style={styles.centered}>
            <ActivityIndicator color="#6366f1" />
          </View>
        ) : error || !data ? (
          <View style={styles.centered}>
            <Ionicons name="alert-circle-outline" size={40} color="#d1d5db" />
            <Text style={styles.title}>Couldn't reach Google Calendar</Text>
            <Text style={styles.body}>
              Check your connection and try again. If it keeps failing, Google
              may have revoked access: disconnect and connect again.
            </Text>
            <Pressable onPress={() => void refetch()} hitSlop={8}>
              <Text style={styles.link}>
                {isRefetching ? 'Retrying…' : 'Retry'}
              </Text>
            </Pressable>
            <Pressable
              onPress={confirmDisconnect}
              hitSlop={8}
              disabled={busy !== null}
            >
              <Text style={[styles.link, styles.danger]}>Disconnect</Text>
            </Pressable>
            {noticeView}
          </View>
        ) : (
          <>
            <View style={styles.section}>
              <View style={styles.row}>
                <Ionicons
                  name="checkmark-circle"
                  size={20}
                  color="#16a34a"
                  style={styles.rowIcon}
                />
                <Text style={styles.rowLabel}>Connected</Text>
              </View>
              <View style={styles.row}>
                <Ionicons
                  name="time-outline"
                  size={20}
                  color="#6b7280"
                  style={styles.rowIcon}
                />
                <Text style={styles.rowLabel}>Last synced</Text>
                <Text style={styles.rowValue}>{formatSyncedAt(data.syncedAt)}</Text>
              </View>
              <Pressable
                onPress={() => void sync()}
                disabled={busy !== null}
                style={({ pressed }) => [
                  styles.row,
                  styles.rowLast,
                  pressed && styles.rowPressed,
                ]}
                accessibilityRole="button"
              >
                <Ionicons
                  name="sync-outline"
                  size={20}
                  color="#6366f1"
                  style={styles.rowIcon}
                />
                <Text style={[styles.rowLabel, styles.accent]}>Sync now</Text>
                {busy === 'sync' ? (
                  <ActivityIndicator size="small" color="#9ca3af" />
                ) : null}
              </Pressable>
            </View>
            {noticeView}
            <Text style={styles.footnote}>
              Tasks sync on their own. Sync now sends every scheduled task again
              and reads Google's changes straight away.
            </Text>

            {writable.length > 0 && (
              <>
                <Text style={styles.sectionHeader}>Add tasks to</Text>
                <View style={styles.section}>
                  {writable.map((c, i) => {
                    const checked = c.id === data.selected;
                    return (
                      <Pressable
                        key={c.id}
                        onPress={() => pickCalendar(c.id, c.summary)}
                        disabled={busy !== null}
                        style={({ pressed }) => [
                          styles.row,
                          i === writable.length - 1 && styles.rowLast,
                          pressed && styles.rowPressed,
                        ]}
                        accessibilityRole="radio"
                        accessibilityState={{ checked }}
                        accessibilityLabel={c.summary}
                      >
                        <View
                          style={[
                            styles.swatch,
                            { backgroundColor: c.color ?? '#9ca3af' },
                          ]}
                        />
                        <Text style={styles.rowLabel} numberOfLines={1}>
                          {c.summary}
                        </Text>
                        {busy === 'select' && checked ? (
                          <ActivityIndicator size="small" color="#9ca3af" />
                        ) : checked ? (
                          <Ionicons name="checkmark" size={20} color="#6366f1" />
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>
                <Text style={styles.footnote}>
                  Switching adds your scheduled tasks to the new calendar.
                  Events already on the old one are not removed.
                </Text>
              </>
            )}

            <View style={[styles.section, styles.sectionGap]}>
              <Pressable
                onPress={confirmDisconnect}
                disabled={busy !== null}
                style={({ pressed }) => [
                  styles.row,
                  styles.rowLast,
                  pressed && styles.rowPressed,
                ]}
                accessibilityRole="button"
              >
                <Ionicons
                  name="unlink-outline"
                  size={20}
                  color="#dc2626"
                  style={styles.rowIcon}
                />
                <Text style={[styles.rowLabel, styles.danger]}>Disconnect</Text>
                {busy === 'disconnect' ? (
                  <ActivityIndicator size="small" color="#9ca3af" />
                ) : null}
              </Pressable>
            </View>
          </>
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f9fafb' },
  content: { padding: 16, paddingBottom: 40 },
  centered: { alignItems: 'center', paddingTop: 56, paddingHorizontal: 24 },
  title: {
    marginTop: 12,
    fontSize: 17,
    fontWeight: '600',
    color: '#111827',
    textAlign: 'center',
  },
  body: {
    marginTop: 6,
    fontSize: 14,
    lineHeight: 20,
    color: '#6b7280',
    textAlign: 'center',
  },
  primaryBtn: {
    marginTop: 20,
    minWidth: 160,
    height: 44,
    paddingHorizontal: 24,
    borderRadius: 10,
    backgroundColor: '#6366f1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnPressed: { backgroundColor: '#4f46e5' },
  primaryBtnText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  disabled: { opacity: 0.6 },
  link: { marginTop: 14, fontSize: 14, fontWeight: '600', color: '#6366f1' },
  sectionHeader: {
    marginTop: 24,
    marginBottom: 8,
    marginLeft: 4,
    fontSize: 13,
    fontWeight: '600',
    color: '#6b7280',
  },
  section: {
    backgroundColor: '#fff',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#e5e7eb',
    overflow: 'hidden',
  },
  sectionGap: { marginTop: 24 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#f3f4f6',
  },
  rowLast: { borderBottomWidth: 0 },
  rowPressed: { backgroundColor: '#f9fafb' },
  rowIcon: { width: 22 },
  rowLabel: { flex: 1, fontSize: 15, color: '#111827' },
  rowValue: { fontSize: 14, color: '#6b7280' },
  accent: { color: '#6366f1', fontWeight: '500' },
  danger: { color: '#dc2626' },
  swatch: { width: 12, height: 12, borderRadius: 6, marginHorizontal: 5 },
  notice: {
    marginTop: 10,
    fontSize: 13,
    lineHeight: 18,
    color: '#15803d',
    textAlign: 'center',
  },
  noticeBad: { color: '#b91c1c' },
  footnote: {
    marginTop: 8,
    marginHorizontal: 4,
    fontSize: 12,
    lineHeight: 17,
    color: '#6b7280',
  },
});
