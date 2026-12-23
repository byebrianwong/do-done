/**
 * A timed Google Calendar event on the Agenda timeline.
 *
 * Drawn hollow, with a dashed outline in the calendar's colour, so a meeting
 * reads as the fixed shape of the day rather than one more thing to do. The
 * same split the list rows make with a hollow dot against a filled ring, and
 * the web week view with a dashed border against a filled block. A tap opens
 * the event in Google Calendar, where events are edited. It cannot be dragged.
 */
import React, { memo, useCallback } from 'react';
import { Linking, Pressable, Text } from 'react-native';
import type { CalendarEvent } from '@do-done/shared';

import { GRID_MAX_FONT_SCALE, clockLabel } from '@/lib/timeline-layout';
import { makeStyles, useColors, useLift } from '@/lib/use-theme';

interface Props {
  event: CalendarEvent;
  start: number;
  end: number;
  continued: boolean;
  top: number;
  height: number;
  left: number;
  width: number;
  tall: boolean;
}

function TimelineEventBlockInner({
  event,
  start,
  end,
  continued,
  top,
  height,
  left,
  width,
  tall,
}: Props) {
  const styles = useStyles();
  const c = useColors();
  const lift = useLift();
  // A calendar's colour is data: lifted in dark, never replaced.
  const color = event.color ? lift(event.color) : c.accent;
  const open = useCallback(() => {
    if (event.html_link) void Linking.openURL(event.html_link).catch(() => {});
  }, [event.html_link]);
  const when = continued
    ? `until ${clockLabel(end)}`
    : `${clockLabel(start)} – ${clockLabel(end)}`;

  return (
    <Pressable
      onPress={event.html_link ? open : undefined}
      style={({ pressed }) => [
        styles.block,
        !tall && styles.short,
        {
          top,
          height: height - 2,
          left: `${left * 100}%`,
          width: `${width * 100}%`,
          borderColor: color,
        },
        pressed && styles.pressed,
      ]}
      accessibilityRole="link"
      accessibilityLabel={`${event.title}, ${when}, calendar event`}
      accessibilityHint={event.html_link ? 'Opens in Google Calendar' : undefined}
    >
      <Text
        style={styles.title}
        numberOfLines={tall ? 2 : 1}
        maxFontSizeMultiplier={GRID_MAX_FONT_SCALE}
      >
        {event.title}
      </Text>
      {tall ? (
        <Text
          style={styles.time}
          numberOfLines={1}
          maxFontSizeMultiplier={GRID_MAX_FONT_SCALE}
        >
          {when}
        </Text>
      ) : null}
    </Pressable>
  );
}

export const TimelineEventBlock = memo(TimelineEventBlockInner);

const useStyles = makeStyles((c) => ({
  block: {
    position: 'absolute',
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 3,
    overflow: 'hidden',
    // The time is drawn whole or not at all. When it does not fit under the
    // title it wraps into a second column, which starts past the right edge and
    // is clipped. That is why both lines are as wide as the block.
    flexWrap: 'wrap',
    // More than the right padding, which would otherwise show the time's edge.
    columnGap: 8,
    // Opaque, so an event drawn beside a task never shows grid lines through.
    backgroundColor: c.surface,
    marginRight: 2,
  },
  // One line and no more, so it is centred and needs no padding of its own. With
  // the padding, a 15-minute block cut its title off at the default text size.
  short: { paddingVertical: 0, justifyContent: 'center' },
  pressed: { opacity: 0.6 },
  title: { width: '100%', fontSize: 13, fontWeight: '500', color: c.textSecondary },
  // textMuted on a surface clears 4.5:1 in both schemes.
  time: { width: '100%', fontSize: 11, color: c.textMuted, marginTop: 1 },
}));
