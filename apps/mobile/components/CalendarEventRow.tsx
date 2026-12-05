import React from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { formatEventTime, type CalendarEvent } from '@do-done/shared';

import { makeStyles, useColors, useLift } from '@/lib/use-theme';

/**
 * A read-only Google Calendar event row (Today's schedule, Upcoming day
 * groups). Deliberately quieter than a task row — a hollow colored dot
 * (events) vs the filled checkbox (tasks) — and it opens Google Calendar on
 * tap since events are edited there, not in DoDone.
 */
export default function CalendarEventRow({ event }: { event: CalendarEvent }) {
  const styles = useStyles();
  const c = useColors();
  const lift = useLift();
  // The calendar's own colour is data, so dark mode lifts it rather than
  // replacing it. An event with no colour takes the accent.
  const color = event.color ? lift(event.color) : c.accent;
  const time = formatEventTime(event) ?? 'All day';

  return (
    <Pressable
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      onPress={
        event.html_link
          ? () => {
              void Linking.openURL(event.html_link!).catch(() => {});
            }
          : undefined
      }
    >
      <View style={[styles.dot, { borderColor: color }]} />
      <Text style={styles.time}>{time}</Text>
      <Text style={styles.title} numberOfLines={1}>
        {event.title}
      </Text>
    </Pressable>
  );
}

const useStyles = makeStyles((c) => ({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 5,
  },
  rowPressed: { opacity: 0.6 },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1.5,
    backgroundColor: 'transparent',
  },
  time: {
    fontSize: 12,
    color: c.textFaint,
    fontVariant: ['tabular-nums'],
  },
  title: {
    flex: 1,
    fontSize: 13,
    color: c.textTertiary,
  },
}));
