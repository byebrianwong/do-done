import React, { useEffect, useRef } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { CLAMPED_SHELL, ROW_ARRIVE_MS, prefersReducedMotion } from '@/lib/use-row-exit';

const UNCLAMPED = 10_000;

/**
 * Folds its content shut when `departing` turns true: height to zero and a
 * fade, over the same {@link ROW_ARRIVE_MS} a row takes. For a section header
 * the list is about to stop drawing (`useSectionTransitions` keeps it as a
 * ghost for exactly that long). A task row does this through `useRowExit`
 * instead, which it already carries.
 *
 * The height is read from an inner view, which keeps its natural height while
 * the outer one is clamped (see `CLAMPED_SHELL`). Reduce motion does nothing: the header goes with
 * the data, as it always did.
 */
export function FoldAway({
  departing,
  children,
}: {
  departing: boolean;
  children: React.ReactNode;
}) {
  const height = useSharedValue(0);
  const progress = useSharedValue(0);
  // Whether it has ever folded. Until then there is no animation to run and no
  // style to return, so an idle header costs a scrolling list nothing.
  const folded = useRef(false);
  const moved = useSharedValue(false);

  useEffect(() => {
    if (!departing && !folded.current) return;
    folded.current = true;
    if (prefersReducedMotion()) {
      progress.value = 0;
      return;
    }
    // Back to 0 as well as to 1: a header that refilled before it finished
    // folding is reused for the real one, and must open again.
    progress.value = withTiming(departing ? 1 : 0, {
      duration: ROW_ARRIVE_MS,
      easing: Easing.out(Easing.quad),
    });
  }, [departing, progress]);

  const style = useAnimatedStyle(() => {
    if (!moved.value) {
      if (progress.value === 0) return {};
      moved.value = true;
    }
    return {
      opacity: 1 - progress.value,
      maxHeight:
        progress.value === 0 ? UNCLAMPED : height.value * (1 - progress.value),
    };
  });

  const onLayout = (e: LayoutChangeEvent) => {
    height.value = e.nativeEvent.layout.height;
  };

  return (
    <Animated.View
      style={[CLAMPED_SHELL, style]}
      accessibilityElementsHidden={departing}
      importantForAccessibility={departing ? 'no-hide-descendants' : 'auto'}
    >
      <View onLayout={onLayout} collapsable={false}>
        {children}
      </View>
    </Animated.View>
  );
}
