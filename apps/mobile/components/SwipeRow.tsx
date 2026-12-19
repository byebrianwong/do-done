import React, { useCallback, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  runOnUI,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { SWIPE_RETURN_SPRING, dragPosition, swipeRelease } from '@/lib/swipe-actions';

export interface SwipeRowMethods {
  /** Send an open row home. */
  close(): void;
}

interface SwipeRowProps {
  ref?: React.Ref<SwipeRowMethods>;
  enabled?: boolean;
  /** Width of the panel a swipe to the right uncovers. */
  leftWidth: number;
  /** Width of the buttons a swipe to the left uncovers. */
  rightWidth: number;
  renderLeft: () => React.ReactNode;
  renderRight: () => React.ReactNode;
  /** A swipe to the right was let go far enough out. The row is on its way home. */
  onComplete: () => void;
  children: React.ReactNode;
}

/** Which panel is uncovered: 1 the left one, -1 the right one, 0 neither. */
type Side = -1 | 0 | 1;

/**
 * A list row that swipes: right to complete, left for buttons.
 *
 * It replaces gesture-handler's `ReanimatedSwipeable`. That one built both
 * panels, three animated styles and two gestures for every row as it mounted,
 * which was about 40% of all the work of scrolling a task list. Here an idle
 * row has one gesture and one animated style. A panel is mounted when a swipe
 * first uncovers it, and goes once the row is home.
 *
 * The panels' widths are passed in for that reason. Measuring them would mean
 * mounting them first.
 *
 * The rules (friction, thresholds, what a release does) are in
 * `lib/swipe-actions.ts`.
 */
export function SwipeRow({
  ref,
  enabled = true,
  leftWidth,
  rightWidth,
  renderLeft,
  renderRight,
  onComplete,
  children,
}: SwipeRowProps) {
  const x = useSharedValue(0);
  // Where the current drag began, so a row caught mid-spring does not jump.
  const start = useSharedValue(0);
  const opened = useSharedValue(false);
  // The side React has been told about, so it hears once per change.
  const uncovered = useSharedValue<Side>(0);
  const [side, setSide] = useState<Side>(0);
  const [isOpen, setIsOpen] = useState(false);

  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const complete = useCallback(() => onCompleteRef.current(), []);

  const settle = useCallback(
    (open: boolean, velocity: number) => {
      'worklet';
      if (opened.value !== open) {
        opened.value = open;
        runOnJS(setIsOpen)(open);
      }
      x.value = withSpring(
        open ? -rightWidth : 0,
        { ...SWIPE_RETURN_SPRING, velocity },
        (finished) => {
          if (finished && !open) {
            uncovered.value = 0;
            runOnJS(setSide)(0);
          }
        }
      );
    },
    [opened, rightWidth, uncovered, x]
  );

  const close = useCallback(() => runOnUI(settle)(false, 0), [settle]);
  useImperativeHandle(ref, () => ({ close }), [close]);

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .enabled(enabled)
        .activeOffsetX([-10, 10])
        .onStart((e) => {
          // Less the travel it took to activate, so the row starts still.
          start.value = x.value - dragPosition(0, e.translationX, leftWidth, rightWidth);
        })
        .onUpdate((e) => {
          const next = dragPosition(start.value, e.translationX, leftWidth, rightWidth);
          x.value = next;
          const now = next > 0 ? 1 : next < 0 ? -1 : 0;
          if (now !== 0 && now !== uncovered.value) {
            uncovered.value = now;
            runOnJS(setSide)(now);
          }
        })
        .onEnd((e) => {
          const release = swipeRelease(opened.value, e.translationX, e.velocityX);
          // Completing turns the row round on the frame the finger leaves it,
          // so a fast flick must not carry it further out first.
          settle(release === 'open', release === 'complete' ? 0 : e.velocityX / 2);
          if (release === 'complete') runOnJS(complete)();
        })
        .onFinalize((_e, success) => {
          // Cancelled mid-drag, by the list starting to scroll for example.
          if (!success && x.value !== (opened.value ? -rightWidth : 0)) settle(opened.value, 0);
        }),
    [enabled, leftWidth, rightWidth, complete, settle, start, x, opened, uncovered]
  );

  // Nothing until the first swipe, so an idle row is not one of the views
  // Reanimated re-applies on every frame of a scroll.
  const moved = useSharedValue(false);
  const rowStyle = useAnimatedStyle(() => {
    if (!moved.value) {
      if (x.value === 0) return {};
      moved.value = true;
    }
    return { transform: [{ translateX: x.value }] };
  });

  return (
    <GestureDetector gesture={pan}>
      <View style={styles.container} collapsable={false}>
        {side === 1 ? <View style={[StyleSheet.absoluteFill, styles.left]}>{renderLeft()}</View> : null}
        {side === -1 ? <View style={[StyleSheet.absoluteFill, styles.right]}>{renderRight()}</View> : null}
        <Animated.View style={rowStyle}>
          {children}
          {/* While the buttons are out, a tap on the row only puts it back. */}
          {isOpen ? (
            <Pressable style={StyleSheet.absoluteFill} onPress={close} accessible={false} />
          ) : null}
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  container: { overflow: 'hidden' },
  left: { flexDirection: 'row' },
  right: { flexDirection: 'row-reverse' },
});
