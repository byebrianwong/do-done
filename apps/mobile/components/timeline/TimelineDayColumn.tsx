/**
 * One day's column on the Agenda timeline: its blocks, laid out side by side
 * where they overlap, and the now line when the day is today.
 *
 * The hour lines are drawn once behind every column by the view, not per
 * column. The overlap layout is `layoutOverlaps` in `lib/timeline-layout.ts`.
 */
import React, { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import type { Task } from '@do-done/shared';

import { NowLine } from '@/components/timeline/NowLine';
import { TimelineEventBlock } from '@/components/timeline/TimelineEventBlock';
import { TimelineTaskBlock } from '@/components/timeline/TimelineTaskBlock';
import {
  blockFrame,
  layoutOverlaps,
  type TimedItem,
} from '@/lib/timeline-layout';
import { makeStyles } from '@/lib/use-theme';

interface Props {
  timed: TimedItem[];
  isToday: boolean;
  /** From `hourHeightFor`: the axis grows with the phone's text size. */
  hourHeight: number;
  /** Pixel width of this column, for a drag that crosses into the next. */
  columnWidth: number;
  dayIndex: number;
  dayCount: number;
  colorFor: (task: Task) => string;
  onPress: (task: Task) => void;
  onDrop: (task: Task, start: number, dayIndex: number) => void;
  onDragChange: (dragging: boolean) => void;
}

function TimelineDayColumnInner({
  timed,
  isToday,
  hourHeight,
  columnWidth,
  dayIndex,
  dayCount,
  colorFor,
  onPress,
  onDrop,
  onDragChange,
}: Props) {
  const styles = useStyles();
  const placed = useMemo(() => layoutOverlaps(timed), [timed]);

  return (
    <View style={[styles.column, dayIndex > 0 && styles.divider, isToday && styles.today]}>
      {placed.map((p) => {
        const frame = blockFrame(p, hourHeight);
        const item = p.item;
        // Keyed by start too: a dropped task mounts fresh at its new time
        // instead of this instance resetting its drag offset a frame late.
        const key = `${item.id}@${item.start}`;
        if (item.kind === 'event') {
          return (
            <TimelineEventBlock
              key={key}
              event={item.event}
              start={item.start}
              end={item.end}
              continued={item.continued}
              {...frame}
            />
          );
        }
        return (
          <TimelineTaskBlock
            key={key}
            task={item.task}
            color={colorFor(item.task)}
            start={item.start}
            end={item.end}
            {...frame}
            hourHeight={hourHeight}
            columnWidth={columnWidth}
            dayIndex={dayIndex}
            dayCount={dayCount}
            onPress={onPress}
            onDrop={onDrop}
            onDragChange={onDragChange}
          />
        );
      })}
      {isToday ? <NowLine hourHeight={hourHeight} /> : null}
    </View>
  );
}

export const TimelineDayColumn = memo(TimelineDayColumnInner);

const useStyles = makeStyles((c) => ({
  column: { flex: 1, position: 'relative', paddingRight: 2 },
  divider: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: c.border },
  // Today reads as today all the way down, as on the web week view.
  today: { backgroundColor: c.accentSoft },
}));
