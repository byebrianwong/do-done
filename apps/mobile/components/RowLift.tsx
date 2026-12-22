import React, { useEffect, useLayoutEffect, useState } from 'react';
import { View } from 'react-native';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useOnCellActiveAnimation } from 'react-native-draggable-flatlist';

import { prefersReducedMotion } from '@/lib/use-row-exit';
import { makeStyles, useColors } from '@/lib/use-theme';

/**
 * The lift a task row gets when it is picked up to drag.
 *
 * It used to swap to a grey background at 90% opacity in one frame, which read
 * as the row being disabled rather than held. Now it grows slightly and takes
 * a shadow, on the library's own spring, and settles back the same way when
 * it is put down. The Projects tab has done this since it was written, through
 * the library's `ScaleDecorator`; this is that, with a shadow and a smaller
 * scale, since a task row is full width and 10% would push it off both edges.
 *
 * Driven by `useOnCellActiveAnimation`, a shared value the library springs on
 * the UI thread. Must be rendered inside a `DraggableFlatList` cell.
 *
 * Reduce motion keeps the old static tint, so a held row still looks held.
 */
const LIFT_SCALE = 1.02;
/** Module-level: the hook copies it into a shared value whenever it changes. */
const LIFT_SPRING = { mass: 0.1 };
/** The library's own spring with that mass, for the first rise. */
const RISE_SPRING = { damping: 20, stiffness: 100, ...LIFT_SPRING };

export function RowLift({
  isActive,
  children,
}: {
  isActive: boolean;
  children: React.ReactNode;
}) {
  // Whether this row has ever been picked up. Sticky, so the spring back down
  // still plays after the drop. Until then the row carries no animation.
  const [held, setHeld] = useState(isActive);
  if (isActive && !held) setHeld(true);
  const [lift, setLift] = useState<LiftStyle>();
  const styles = useStyles();

  if (prefersReducedMotion()) {
    return <View style={isActive ? styles.activeStatic : undefined}>{children}</View>;
  }
  return (
    <Animated.View style={lift}>
      {children}
      {held ? <LiftMotion onStyle={setLift} /> : null}
    </Animated.View>
  );
}

type LiftStyle = React.ComponentProps<typeof Animated.View>['style'];

/**
 * The lift itself. It draws nothing and hands its style to the row.
 *
 * A component of its own so that only a row someone picked up pays for it.
 * Every row used to build it while scrolling into view, and the library's hook
 * starts a spring as it mounts, even from 0 to 0.
 */
function LiftMotion({ onStyle }: { onStyle: (style: LiftStyle) => void }) {
  const { onActiveAnim } = useOnCellActiveAnimation({
    animationConfig: LIFT_SPRING,
  });
  const shadow = useColors().shadow;
  // `onActiveAnim` starts at 1 here, because the row is already held when this
  // mounts. This value makes the first rise a spring as well.
  const rise = useSharedValue(0);
  useEffect(() => {
    rise.value = withSpring(1, RISE_SPRING);
  }, [rise]);

  const style = useAnimatedStyle(() => {
    const p = Math.min(rise.value, onActiveAnim.value);
    const lifted = p > 0.01;
    return {
      transform: [{ scale: interpolate(p, [0, 1], [1, LIFT_SCALE]) }],
      shadowColor: shadow,
      shadowOpacity: p * 0.16,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
      elevation: lifted ? 6 : 0,
    };
  }, [shadow]);

  useLayoutEffect(() => onStyle(style), [style, onStyle]);
  return null;
}

const useStyles = makeStyles((c) => ({
  activeStatic: { opacity: 0.9, backgroundColor: c.fill },
}));
