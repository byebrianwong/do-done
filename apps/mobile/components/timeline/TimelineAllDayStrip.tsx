/**
 * The strip above the time axis: what belongs to a day but not to an hour.
 *
 * All-day events, tasks scheduled on the day with no time, and tasks whose
 * only date is a deadline on the day. Most dated tasks in DoDone have a day
 * and no time, so on most days this strip holds more than the grid does.
 *
 * Each column shows three rows and a "+N" that opens the whole strip, so a
 * busy day cannot push the grid off the screen.
 */
import React, { memo, useCallback, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { Task } from '@do-done/shared';

import {
  GUTTER_MAX_FONT_SCALE,
  GUTTER_PADDING,
  type AllDayItem,
  type DayContent,
} from '@/lib/timeline-layout';
import { makeStyles, useColors, useLift } from '@/lib/use-theme';

const COLLAPSED_ROWS = 3;

interface Props {
  contents: DayContent[];
  /** From `gutterWidth`, so the columns line up with the grid below. */
  gutter: number;
  colorFor: (task: Task) => string;
  onPress: (task: Task) => void;
  /** Whether to say the range is empty. Only once the tasks have loaded. */
  canShowEmpty: boolean;
}

function TimelineAllDayStripInner({
  contents,
  gutter,
  colorFor,
  onPress,
  canShowEmpty,
}: Props) {
  const styles = useStyles();
  const c = useColors();
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((v) => !v), []);
  const most = Math.max(0, ...contents.map((c) => c.allDay.length));
  const empty = contents.every((c) => c.allDay.length === 0 && c.timed.length === 0);

  const label = (
    <Text
      style={[styles.gutterLabel, { width: gutter }]}
      numberOfLines={1}
      maxFontSizeMultiplier={GUTTER_MAX_FONT_SCALE}
    >
      Anytime
    </Text>
  );

  if (most === 0) {
    return (
      <View style={styles.row}>
        {label}
        <View style={styles.emptyCell}>
          {canShowEmpty && empty ? (
            <Text style={styles.emptyText}>
              {contents.length === 1 ? 'Nothing scheduled' : 'Nothing scheduled these days'}
            </Text>
          ) : null}
        </View>
      </View>
    );
  }

  const limit = open || most <= COLLAPSED_ROWS + 1 ? Infinity : COLLAPSED_ROWS;

  return (
    <View style={styles.row}>
      {label}
      {contents.map((c, i) => {
        const shown = c.allDay.slice(0, limit);
        const hidden = c.allDay.length - shown.length;
        return (
          <View key={c.day} style={[styles.cell, i > 0 && styles.divider]}>
            {shown.map((item) => (
              <Chip key={item.id} item={item} colorFor={colorFor} onPress={onPress} />
            ))}
            {hidden > 0 ? (
              <Pressable
                onPress={toggle}
                hitSlop={4}
                accessibilityRole="button"
                accessibilityLabel={`Show ${hidden} more`}
              >
                <Text style={styles.more}>+{hidden}</Text>
              </Pressable>
            ) : null}
          </View>
        );
      })}
      {open ? (
        <Pressable
          onPress={toggle}
          style={styles.collapse}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel="Show fewer"
        >
          <Ionicons name="chevron-up" size={14} color={c.textMuted} />
        </Pressable>
      ) : null}
    </View>
  );
}

const Chip = memo(function Chip({
  item,
  colorFor,
  onPress,
}: {
  item: AllDayItem;
  colorFor: (task: Task) => string;
  onPress: (task: Task) => void;
}) {
  const styles = useStyles();
  const c = useColors();
  const lift = useLift();
  if (item.kind === 'event') {
    const color = item.event.color ? lift(item.event.color) : c.accent;
    const link = item.event.html_link;
    return (
      <Pressable
        onPress={link ? () => void Linking.openURL(link).catch(() => {}) : undefined}
        style={({ pressed }) => [styles.chip, styles.eventChip, { borderColor: color }, pressed && styles.pressed]}
        accessibilityRole="link"
        accessibilityLabel={`${item.event.title}, all day, calendar event`}
      >
        <Text style={styles.eventText} numberOfLines={1}>
          {item.event.title}
        </Text>
      </Pressable>
    );
  }
  const color = colorFor(item.task);
  return (
    <Pressable
      onPress={() => onPress(item.task)}
      style={({ pressed }) => [
        styles.chip,
        { borderLeftColor: color },
        pressed && styles.pressed,
      ]}
      accessibilityRole="button"
      accessibilityLabel={
        item.deadline ? `${item.task.title}, deadline` : `${item.task.title}, anytime`
      }
    >
      {item.deadline ? <Ionicons name="flag" size={10} color={c.warning} /> : null}
      <Text style={styles.taskText} numberOfLines={1}>
        {item.task.title}
      </Text>
    </Pressable>
  );
});

export const TimelineAllDayStrip = memo(TimelineAllDayStripInner);

const useStyles = makeStyles((c) => ({
  row: {
    flexDirection: 'row',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.borderStrong,
    paddingVertical: 4,
    minHeight: 30,
  },
  gutterLabel: {
    fontSize: 10,
    color: c.textMuted,
    textAlign: 'right',
    paddingRight: GUTTER_PADDING,
    paddingTop: 5,
  },
  cell: { flex: 1, paddingHorizontal: 2, gap: 2 },
  divider: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: c.border },
  emptyCell: { flex: 1, justifyContent: 'center', paddingHorizontal: 6 },
  emptyText: { fontSize: 13, color: c.textMuted },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    borderRadius: 4,
    borderLeftWidth: 3,
    paddingHorizontal: 5,
    paddingVertical: 3,
    backgroundColor: c.surface,
  },
  eventChip: {
    borderWidth: 1,
    borderLeftWidth: 1,
    borderStyle: 'dashed',
  },
  pressed: { opacity: 0.6 },
  taskText: { flexShrink: 1, fontSize: 12, fontWeight: '500', color: c.text },
  eventText: { fontSize: 12, color: c.textSecondary },
  more: { fontSize: 12, fontWeight: '600', color: c.accent, paddingHorizontal: 5, paddingVertical: 2 },
  collapse: { position: 'absolute', right: 6, bottom: 2 },
}));
