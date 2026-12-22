import React, { useEffect, useLayoutEffect, useState } from 'react';
import { Text, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { TASK_COMPLETE_CHECK_MS, TASK_COMPLETE_HALO_MS } from '@do-done/shared';

import { prefersReducedMotion } from '@/lib/use-row-exit';

/**
 * The check and the halo inside a row's ring.
 *
 * Both are mounted only when they are needed. They used to be part of every
 * row, scaled to nothing, so each row paid for their animations as it scrolled
 * into view and almost none of them ever ran.
 */

/**
 * The tick inside the ring. It springs in when `checked` turns true and shrinks
 * away when it turns false.
 *
 * A row that was already done when it appeared gets plain text: nothing has
 * happened to it, so there is nothing to animate.
 */
export function RingCheck({
  checked,
  style,
}: {
  checked: boolean;
  style: StyleProp<TextStyle>;
}) {
  const [initial] = useState(checked);
  // Sticky, so the tick is still there to shrink when the task is reopened.
  const [changed, setChanged] = useState(false);
  if (checked !== initial && !changed) setChanged(true);

  if (changed || checked !== initial) {
    return <MovingCheck from={initial} checked={checked} style={style} />;
  }
  return checked ? <Text style={style}>✓</Text> : null;
}

function MovingCheck({
  from,
  checked,
  style,
}: {
  from: boolean;
  checked: boolean;
  style: StyleProp<TextStyle>;
}) {
  const scale = useSharedValue(from ? 1 : 0);

  useLayoutEffect(() => {
    if (prefersReducedMotion()) {
      scale.value = checked ? 1 : 0;
      return;
    }
    scale.value = checked
      ? withSpring(1, { damping: 9, stiffness: 260 })
      : withTiming(0, { duration: TASK_COMPLETE_CHECK_MS });
  }, [checked, scale]);

  const animated = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
    opacity: scale.value,
  }));
  return <Animated.Text style={[style, animated]}>✓</Animated.Text>;
}

/**
 * A hairline copy of the ring, expanding out of it and dissolving. It plays once
 * as it mounts; the row mounts it for a completion and drops it afterwards (see
 * `haloing` in `lib/use-row-exit.ts`).
 */
export function CompletionHalo({ style }: { style: StyleProp<ViewStyle> }) {
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = withTiming(1, {
      duration: TASK_COMPLETE_HALO_MS,
      easing: Easing.out(Easing.cubic),
    });
  }, [progress]);

  const animated = useAnimatedStyle(() => ({
    opacity: 0.6 * (1 - progress.value),
    transform: [{ scale: 1 + progress.value * 1.5 }],
  }));
  return <Animated.View style={[style, animated]} pointerEvents="none" />;
}
