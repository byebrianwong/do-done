/**
 * The hooks behind mobile's everyday pops. The rules are in
 * `lib/happy-motion.ts`; this file only drives Reanimated.
 */
import { useEffect, useRef } from 'react';
import {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
  type EntryAnimationsValues,
} from 'react-native-reanimated';
import {
  COUNT_BUMP_RISE_MS,
  COUNT_BUMP_SCALE,
  HAPPY_SPRING,
  PICK_POP_DIP_MS,
  PICK_POP_DIP_SCALE,
  PICK_POP_PEAK_SCALE,
  PICK_POP_RISE_MS,
  POP_IN_FROM_SCALE,
  POP_IN_MS,
} from '@do-done/shared';

import { shouldPop, type PopKind } from './happy-motion';
import { reduceMotionNow, useReduceMotion } from './reduce-motion';

const SPRING = { ...HAPPY_SPRING };

/**
 * A scale style that pops whenever `value` changes after the first render.
 *
 * `pick` dips, rises past 1 and springs back: a chip that just took a value.
 * `count` grows and springs back: a number that just changed.
 *
 * Pass a primitive (an id, a label, a count), since values compare with
 * `Object.is`. Reduce Motion skips the pop.
 */
export function usePopOnChange(value: unknown, kind: PopKind) {
  const scale = useSharedValue(1);
  const previous = useRef(value);
  useEffect(() => {
    const before = previous.current;
    previous.current = value;
    if (!shouldPop(kind, before, value) || reduceMotionNow()) return;
    const ease = { easing: Easing.out(Easing.quad) };
    scale.value =
      kind === 'pick'
        ? withSequence(
            withTiming(PICK_POP_DIP_SCALE, { duration: PICK_POP_DIP_MS, ...ease }),
            withTiming(PICK_POP_PEAK_SCALE, { duration: PICK_POP_RISE_MS, ...ease }),
            withSpring(1, SPRING)
          )
        : withSequence(
            withTiming(COUNT_BUMP_SCALE, { duration: COUNT_BUMP_RISE_MS, ...ease }),
            withSpring(1, SPRING)
          );
  }, [value, kind, scale]);
  // Nothing until the first pop. An idle animated view costs work on every
  // frame of a scroll, and every section header carries one of these.
  const moved = useSharedValue(false);
  return useAnimatedStyle(() => {
    if (!moved.value) {
      if (scale.value === 1) return {};
      moved.value = true;
    }
    return { transform: [{ scale: scale.value }] };
  });
}

/**
 * Entering animation for an inline popover: it grows from 94% on the gentle
 * spring while it fades in. Pass it only when Reduce Motion is off; with it
 * on, pass nothing and the popover appears at once.
 */
export function popInEntering(values: EntryAnimationsValues) {
  'worklet';
  // `values` is unused, but Reanimated passes it to every entering function.
  void values;
  return {
    initialValues: { opacity: 0, transform: [{ scale: POP_IN_FROM_SCALE }] },
    animations: {
      opacity: withTiming(1, { duration: POP_IN_MS * 0.6 }),
      transform: [{ scale: withSpring(1, SPRING) }],
    },
  };
}

/** {@link popInEntering}, or nothing under Reduce Motion. */
export function usePopInEntering() {
  return useReduceMotion() ? undefined : popInEntering;
}
