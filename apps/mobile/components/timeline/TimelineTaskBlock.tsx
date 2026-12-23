/**
 * A timed task on the Agenda timeline.
 *
 * Tap opens the task editor. Hold and drag moves it: up and down changes its
 * time in 15-minute steps, and in the 3-day view sideways changes its day. The
 * block follows the finger in those steps, so the drop is where it shows.
 *
 * Memoised on plain props. A write to another task leaves this block's task
 * object and its frame unchanged, so it does not re-render.
 *
 * After a drop the parent keys the block by its start, so the moved task
 * mounts fresh at its new place rather than this instance resetting its
 * offset a frame after the new position arrives.
 */
import React, { memo, useCallback, useState } from 'react';
import { Text } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import type { Task } from '@do-done/shared';

import { hapticMedium, hapticSelection } from '@/lib/haptics';
import { reduceMotionNow } from '@/lib/reduce-motion';
import {
  GRID_MAX_FONT_SCALE,
  blockTint,
  clockLabel,
  dropTarget,
  minutesToY,
} from '@/lib/timeline-layout';
import { makeStyles, useColors } from '@/lib/use-theme';

const HOLD_MS = 350;
const SETTLE = { damping: 20, stiffness: 260 };

interface Props {
  task: Task;
  color: string;
  start: number;
  end: number;
  top: number;
  height: number;
  /** 0–1 of the column. */
  left: number;
  width: number;
  tall: boolean;
  hourHeight: number;
  columnWidth: number;
  dayIndex: number;
  dayCount: number;
  onPress: (task: Task) => void;
  /** Called once per drop that changed something. */
  onDrop: (task: Task, start: number, dayIndex: number) => void;
  onDragChange: (dragging: boolean) => void;
}

function TimelineTaskBlockInner({
  task,
  color,
  start,
  end,
  top,
  height,
  left,
  width,
  tall,
  hourHeight,
  columnWidth,
  dayIndex,
  dayCount,
  onPress,
  onDrop,
  onDragChange,
}: Props) {
  const styles = useStyles();
  const c = useColors();
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const lifted = useSharedValue(0);
  const lastStart = useSharedValue(start);
  const lastDay = useSharedValue(dayIndex);
  // What the drag label says while the block is held; null at rest.
  const [dragLabel, setDragLabel] = useState<string | null>(null);

  const length = end - start;

  const showLabel = useCallback(
    (minutes: number | null) => {
      setDragLabel(minutes === null ? null : clockLabel(minutes));
    },
    []
  );
  const step = useCallback((minutes: number) => {
    hapticSelection();
    setDragLabel(clockLabel(minutes));
  }, []);
  const begin = useCallback(() => {
    hapticMedium();
    onDragChange(true);
    setDragLabel(clockLabel(start));
  }, [onDragChange, start]);
  const finish = useCallback(
    (newStart: number, newDay: number, moved: boolean) => {
      onDragChange(false);
      setDragLabel(null);
      if (moved) onDrop(task, newStart, newDay);
    },
    [onDragChange, onDrop, task]
  );
  const press = useCallback(() => onPress(task), [onPress, task]);

  const reduce = reduceMotionNow();

  const pan = Gesture.Pan()
    .activateAfterLongPress(HOLD_MS)
    .onStart(() => {
      lastStart.value = start;
      lastDay.value = dayIndex;
      lifted.value = reduce ? 1 : withTiming(1, { duration: 120 });
      runOnJS(begin)();
    })
    .onUpdate((e) => {
      const t = dropTarget({
        start,
        length,
        dy: e.translationY,
        dx: e.translationX,
        dayIndex,
        dayCount,
        columnWidth,
        hourHeight,
      });
      if (t.start !== lastStart.value || t.dayIndex !== lastDay.value) {
        lastStart.value = t.start;
        lastDay.value = t.dayIndex;
        ty.value = minutesToY(t.start - start, hourHeight);
        tx.value = (t.dayIndex - dayIndex) * columnWidth;
        runOnJS(step)(t.start);
      }
    })
    .onEnd((e) => {
      const t = dropTarget({
        start,
        length,
        dy: e.translationY,
        dx: e.translationX,
        dayIndex,
        dayCount,
        columnWidth,
        hourHeight,
      });
      if (!t.moved) {
        tx.value = reduce ? 0 : withSpring(0, SETTLE);
        ty.value = reduce ? 0 : withSpring(0, SETTLE);
      }
      // A moved block stays where it was dropped until the write's optimistic
      // patch remounts it there (see the module comment).
      lifted.value = reduce ? 0 : withTiming(0, { duration: 160 });
      runOnJS(finish)(t.start, t.dayIndex, t.moved);
    })
    .onFinalize((_e, success) => {
      // A hold that was cancelled (the scroll took over, the view unmounted).
      if (!success && lifted.value > 0) {
        tx.value = 0;
        ty.value = 0;
        lifted.value = 0;
        runOnJS(showLabel)(null);
        runOnJS(onDragChange)(false);
      }
    });

  const tap = Gesture.Tap().onEnd((_e, success) => {
    if (success) runOnJS(press)();
  });

  const gesture = Gesture.Exclusive(pan, tap);

  // Nothing until the block is first picked up, so an idle block costs a
  // scrolling timeline nothing. The resting zIndex is in `styles.block`.
  const moved = useSharedValue(false);
  const animated = useAnimatedStyle(() => {
    if (!moved.value) {
      if (lifted.value === 0 && tx.value === 0 && ty.value === 0) return {};
      moved.value = true;
    }
    return {
      transform: [
        { translateX: tx.value },
        { translateY: ty.value },
        { scale: 1 + lifted.value * 0.03 },
      ],
      shadowOpacity: lifted.value * 0.18,
      elevation: lifted.value * 6,
      zIndex: lifted.value > 0 ? 10 : 1,
    };
  });

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        style={[
          styles.block,
          !tall && styles.short,
          {
            top,
            height: height - 2,
            left: `${left * 100}%`,
            width: `${width * 100}%`,
            borderLeftColor: color,
            backgroundColor: blockTint(color, c.surface, c.scheme === 'dark' ? 0.22 : 0.14),
          },
          animated,
        ]}
        accessible
        accessibilityRole="button"
        accessibilityLabel={`${task.title}, ${clockLabel(start)}`}
        accessibilityHint="Opens the task. Hold and drag to change its time."
      >
        <Text
          style={styles.title}
          // One line while held, so the time under it always fits.
          numberOfLines={tall && !dragLabel ? 2 : 1}
          maxFontSizeMultiplier={GRID_MAX_FONT_SCALE}
        >
          {/* A short block has one line, so the time it is held at goes first
              on that line. */}
          {dragLabel && !tall ? <Text style={styles.timeDragging}>{dragLabel}  </Text> : null}
          {task.title}
        </Text>
        {tall ? (
          <Text
            style={[styles.time, dragLabel ? styles.timeDragging : null]}
            numberOfLines={1}
            maxFontSizeMultiplier={GRID_MAX_FONT_SCALE}
          >
            {dragLabel ?? `${clockLabel(start)} – ${clockLabel(end)}`}
          </Text>
        ) : null}
      </Animated.View>
    </GestureDetector>
  );
}

export const TimelineTaskBlock = memo(TimelineTaskBlockInner);

const useStyles = makeStyles((c) => ({
  block: {
    position: 'absolute',
    borderLeftWidth: 3,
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
    zIndex: 1,
    shadowColor: c.shadow,
    shadowOffset: { width: 0, height: 3 },
    shadowRadius: 6,
    // Two points of air between neighbours sharing a column.
    marginRight: 2,
  },
  // One line and no more, so it is centred and needs no padding of its own. With
  // the padding, a 15-minute block cut its title off at the default text size.
  short: { paddingVertical: 0, justifyContent: 'center' },
  title: { width: '100%', fontSize: 13, fontWeight: '600', color: c.text },
  // On a tinted fill, so the fill-strength muted text.
  time: { width: '100%', fontSize: 11, color: c.textTertiary, marginTop: 1 },
  timeDragging: { color: c.accentText, fontWeight: '600' },
}));
