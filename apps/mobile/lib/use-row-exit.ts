import {
  createElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import {
  AccessibilityInfo,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
  Easing,
  type AnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';
import {
  ARRIVE_RING_DELAY_MS,
  ARRIVE_RING_FROM_SCALE,
  HAPPY_SPRING,
  SPARK_MS,
  TASK_COMPLETE_ANTICIPATE_MS,
  TASK_COMPLETE_ANTICIPATE_SCALE,
  TASK_COMPLETE_COLLAPSE_MS,
  TASK_COMPLETE_HALO_MS,
  TASK_COMPLETE_HOLD_MS,
  TASK_COMPLETE_SLIDE_PX,
  TASK_COMPLETE_SLIDE_SCALE,
  TASK_DELETE_COLLAPSE_MS,
  TASK_DELETE_DIM_OPACITY,
  TASK_DELETE_HOLD_MS,
  TASK_DELETE_SLIDE_PX,
  TASK_DELETE_SLIDE_SCALE,
  TASK_MOVE_COLLAPSE_MS,
  TASK_MOVE_FADE_MS,
} from '@do-done/shared';

/**
 * Reduce-motion, read synchronously.
 *
 * The row has to decide whether to animate inside the tap handler — an `await`
 * there would cost the frame the whole feature exists to use. So the setting is
 * cached at module load and kept fresh by the OS listener.
 */
let reduceMotion = false;
void AccessibilityInfo.isReduceMotionEnabled().then((v) => {
  reduceMotion = v;
});
AccessibilityInfo.addEventListener('reduceMotionChanged', (v) => {
  reduceMotion = v;
});

/** True when the OS asks us not to animate. */
export function prefersReducedMotion(): boolean {
  return reduceMotion;
}

/**
 * The exit a task row plays on its way out of a list — hold at full height,
 * then collapse to nothing so the rows below slide up into the gap.
 *
 * Three of them share that shape and nothing else. A **completion** holds reading
 * as done and slides right, which says filed; a **deletion** dims where it
 * stands and slides left, further, which says removed; a **move** fades where it
 * stands and closes without travelling, which says it went to another list.
 * Direction is what keeps them apart at a glance — see the deletion and move
 * blocks in `@do-done/shared`'s constants.
 *
 * The row animates its own height rather than the list animating around it.
 * That matters here more than on web — these rows live inside a
 * `DraggableFlatList`, which owns its children's transforms, and a layout
 * animation on the list would be fighting it. Shrinking in place needs no
 * cooperation from the list at all.
 *
 * Height can't be animated from `auto`, so the row reports its natural height
 * via {@link RowExit.onLayout} and the collapse interpolates from that.
 * `maxHeight` rather than `height` so the row keeps sizing itself to its content
 * while idle — an unclamped sentinel means "no constraint".
 *
 * The same shell runs backwards for a row that **arrives**: it mounts clamped
 * to nothing and opens to its natural height, so the rows below are pushed
 * down over {@link ROW_ARRIVE_MS} rather than in one frame. And it runs
 * forwards without the hold for a row that **departs** without being finished
 * (a section folding shut, a task moving from Other tasks up into Focus).
 * Neither travels sideways: nothing was filed or removed, so there is no
 * direction to say.
 */
const UNCLAMPED = 10_000;

/**
 * How long an arrival opens, and a departure closes. The completion's own
 * collapse, so a row opening above a row closing in the same frame keeps the
 * rows under both of them still: the two heights add up to one row the whole
 * way through.
 */
export const ROW_ARRIVE_MS = TASK_COMPLETE_COLLAPSE_MS;

/**
 * What a view that clamps its own height wears while it does.
 *
 * `scroll`, not `hidden`. They crop the same, but they lay out differently.
 * Under `hidden`, the layout engine offers the content only the clamped height,
 * so the content shrinks with its shell. An arriving row then measured itself
 * as 0 high, had nothing to open towards, and popped in when the clamp came
 * off. Under `scroll` the content keeps its natural height.
 */
export const CLAMPED_SHELL = { overflow: 'scroll' } as const;

export interface RowExit {
  /** Spread onto the row's outermost `Animated.View`. */
  style: StyleProp<AnimatedStyle<ViewStyle>>;
  /**
   * Render it anywhere inside that view. It draws nothing. It holds the
   * animation, and is null until the row first needs one: see
   * {@link RowExitMotion}. Leave it out and the row never animates.
   */
  motion: ReactElement | null;
  /**
   * True once the row is shrinking. Drives {@link CLAMPED_SHELL}, which is what
   * makes the clamped height crop rather than just overlap — and which must be
   * off the rest of the time so it can't interfere with the swipe actions the
   * row renders beside itself.
   */
  collapsing: boolean;
  /**
   * Wire to the `onLayout` of a plain view *inside* the shell, wrapping the
   * row's content, so the collapse knows how far to go.
   *
   * Inside rather than on the shell itself, because an arriving row's shell is
   * clamped to zero when it first lays out. The content under it still lays out
   * at its natural height, because the shell wears {@link CLAMPED_SHELL}, so
   * that is where the height has to be read from.
   */
  onLayout: (e: LayoutChangeEvent) => void;
  /**
   * Fold the row shut without the completion's hold or travel. For a row that
   * is leaving the screen without anything having happened to the task. No-op
   * under reduce motion, where the row simply goes with the data.
   */
  depart: () => void;
  /**
   * Open a departing row back up: the list kept it after all (a section
   * reopened, or a task moved back, before the fold finished). React reuses
   * the folding instance for the real row, so without this it stayed at zero.
   */
  undepart: () => void;
  /** Begin the completion's hold-then-collapse. No-op under reduce motion. */
  start: () => void;
  /**
   * Begin the deletion's: dim where it stands, then close leftward.
   *
   * Separate from {@link RowExit.start} rather than a parameter on it because
   * the two are different animations with different timings, and a caller that
   * got the flag wrong would produce a hybrid that reads as neither.
   */
  startDelete: () => void;
  /**
   * True while a deletion is running, hold included. The hold is where the row
   * still has its height and has to show that it is going.
   * Drives the red wash the row paints under itself.
   */
  deleting: boolean;
  /**
   * Begin the move exit: fade where it stands, then close with no slide.
   *
   * For a row whose task still exists and is still open but now belongs to
   * another list, such as a reschedule off Today or a reopen on Completed.
   * It has no direction, so it reads as neither a completion nor a deletion.
   */
  startMove: () => void;
  /** Snap back to full height — for a write that failed. */
  cancel: () => void;
  /**
   * Back to full height on this frame, with no animation.
   *
   * For a move exit whose row is still mounted once the cache has moved it:
   * the task changed section within the same list, and the list reused this
   * row instance there (it is keyed by id). Without this it would sit in its
   * new section at zero height, the row-key trap in CLAUDE.md.
   */
  reset: () => void;
  /**
   * Scale for the ring itself: it squashes and springs back as the task is
   * ticked off, so the control answers the finger instead of only reporting
   * that something changed.
   *
   * Unlike web — where the squash hangs off `:active` and really is the press —
   * this is folded into the completion. A 22px ring is under the thumb at
   * exactly the moment a press-driven squash would be visible, and swipe-to-
   * complete has no press to anticipate from at all.
   */
  ringStyle: StyleProp<AnimatedStyle<ViewStyle>>;
  /**
   * Counts the completions whose halo is still in the air, or 0. Mount a
   * `CompletionHalo` keyed on it while it is not 0.
   */
  haloing: number;
  /**
   * Squash-and-spring the ring, and ring the halo once.
   *
   * Only on the way in: reopening a task is a correction, not an achievement.
   */
  punch: () => void;
  /**
   * True while the celebratory burst is in the air, so the row can mount the
   * particles for exactly those frames and drop them afterwards.
   *
   * Separate from {@link RowExit.punch} because the burst is *gated*:
   * the halo rings on every completion, this one only on a completion that
   * earned it. See `sparkReason` in `@do-done/shared`.
   */
  sparking: boolean;
  /** Throw the burst. */
  spark: () => void;
}

export interface RowExitOptions {
  /**
   * Mount clamped shut and open up. Read once, on mount. Only for a row a write
   * just put here: see `lib/row-arrival.ts` for how a row knows.
   */
  arrive?: boolean;
}

/** What an arriving row draws until its animation is attached: nothing. */
const SHUT: ViewStyle = { opacity: 0, maxHeight: 0 };
const RING_SMALL: ViewStyle = { transform: [{ scale: ARRIVE_RING_FROM_SCALE }] };

/** The values the exits drive. */
interface ExitValues {
  progress: SharedValue<number>;
  naturalHeight: SharedValue<number>;
  /**
   * The condemned dim, on its own clock: it runs across the deletion's *hold*,
   * while `progress` is still waiting to start the collapse.
   */
  dim: SharedValue<number>;
  /** The move exit's fade, also on its own clock ahead of the collapse. */
  fade: SharedValue<number>;
  /**
   * Which way the row leaves, and how hard. Held as shared values rather than
   * branched inside the worklet so the style has one expression for both exits
   * — the animation is the same, only its vector differs.
   */
  slidePx: SharedValue<number>;
  slideScale: SharedValue<number>;
  ringScale: SharedValue<number>;
}

interface ExitMotion {
  values: ExitValues;
  style: AnimatedStyle<ViewStyle>;
  ringStyle: AnimatedStyle<ViewStyle>;
}

/**
 * The animation itself. It draws nothing and hands its styles to the row.
 *
 * A component of its own so that a row builds it on first use. Seven shared
 * values and two animated styles used to be set up for every row as it scrolled
 * into view, and most rows are never completed, deleted or moved. An idle
 * animated style also costs work on every frame of a scroll: see "An idle
 * animated view costs work on every frame" in CLAUDE.md.
 */
function RowExitMotion({
  arriving,
  onReady,
}: {
  arriving: boolean;
  onReady: (motion: ExitMotion) => void;
}) {
  const progress = useSharedValue(arriving ? 1 : 0);
  const naturalHeight = useSharedValue(0);
  const dim = useSharedValue(0);
  const fade = useSharedValue(0);
  const slidePx = useSharedValue(arriving ? 0 : TASK_COMPLETE_SLIDE_PX);
  const slideScale = useSharedValue(arriving ? 1 : TASK_COMPLETE_SLIDE_SCALE);
  // An arriving row's ring starts small and pops up as the row opens. The
  // height does not overshoot (it would push the rows below down and back);
  // the ring moves nothing else, so it is the part that bounces.
  const ringScale = useSharedValue(arriving ? ARRIVE_RING_FROM_SCALE : 1);

  const style = useAnimatedStyle(() => ({
    // Two fades multiplied: the deletion's dim, which runs first and stops
    // short of invisible so the row stays readable, and the collapse's, which
    // finishes the job. A completion never touches `dim`, so it is the second
    // one alone.
    // The move exit's fade is a third factor, and the only one that reaches
    // zero before the collapse starts.
    opacity:
      (1 - progress.value) *
      (1 - dim.value * (1 - TASK_DELETE_DIM_OPACITY)) *
      (1 - fade.value),
    maxHeight:
      progress.value === 0
        ? UNCLAMPED
        : naturalHeight.value * (1 - progress.value),
    // Two more reads of the same `progress`: the row travels as its height
    // closes, and which way it travels is what tells the two exits apart.
    // Rightward continues the swipe that completes a task; leftward continues
    // the swipe that reveals Delete. Either way a tap inherits the vector for
    // free, and it is free in layout terms as well: `transform` never touches
    // layout, so the collapse underneath is unaffected and the rows below still
    // travel for exactly the collapse's duration.
    transform: [
      { translateX: progress.value * slidePx.value },
      { scale: 1 - progress.value * (1 - slideScale.value) },
    ],
  }));

  const ringStyle = useAnimatedStyle(() => ({
    transform: [{ scale: ringScale.value }],
  }));

  // Layout, so the styles are on the row before this frame is painted.
  useLayoutEffect(() => {
    onReady({
      values: { progress, naturalHeight, dim, fade, slidePx, slideScale, ringScale },
      style,
      ringStyle,
    });
    // Once. Everything handed over keeps its identity for this mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}

export function useRowExit(
  options: RowExitOptions = {}
): RowExit {
  // Decided once. A row is arriving on the frame it mounts and never again.
  const [arriving] = useState(
    () => options.arrive === true && !prefersReducedMotion()
  );
  const arriveStarted = useRef(false);
  const arriveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Whether this row has needed the animation yet. Sticky.
  const [engaged, setEngaged] = useState(arriving);
  const [motion, setMotion] = useState<ExitMotion | null>(null);
  const values = useRef<ExitValues | null>(null);
  const waiting = useRef<((v: ExitValues) => void)[]>([]);
  // The content's natural height, kept here until there is a value to hold it.
  const height = useRef(0);

  const onReady = useCallback((ready: ExitMotion) => {
    values.current = ready.values;
    ready.values.naturalHeight.value = height.current;
    setMotion(ready);
    const steps = waiting.current;
    waiting.current = [];
    for (const step of steps) step(ready.values);
  }, []);

  /**
   * Drive the animation, building it first if this is the first time. The
   * build lands in the same React commit as whatever the caller is changing,
   * so a tap still starts its animation on the frame it is drawn.
   */
  const drive = useCallback((step: (v: ExitValues) => void) => {
    if (values.current) {
      step(values.current);
      return;
    }
    waiting.current.push(step);
    setEngaged(true);
  }, []);

  // An arriving row starts cropped: its shell is clamped shut until it opens.
  const [collapsing, setCollapsing] = useState(arriving);
  const [deleting, setDeleting] = useState(false);
  const [sparking, setSparking] = useState(false);
  const sparkTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [haloing, setHaloing] = useState(0);
  const haloCount = useRef(0);
  const haloTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (sparkTimer.current) clearTimeout(sparkTimer.current);
      if (haloTimer.current) clearTimeout(haloTimer.current);
      if (arriveTimer.current) clearTimeout(arriveTimer.current);
    },
    []
  );

  const onLayout = useCallback(
    (e: LayoutChangeEvent) => {
      // Read from the content inside the shell, which keeps its natural height
      // however far the shell is clamped, so this is right mid-collapse too.
      const natural = e.nativeEvent.layout.height;
      height.current = natural;
      if (values.current) values.current.naturalHeight.value = natural;
      // An arriving row opens once it knows how tall it is. Before this frame
      // the shell is at zero and there is nothing to interpolate towards.
      if (arriving && !arriveStarted.current) {
        arriveStarted.current = true;
        drive(({ progress, ringScale }) => {
          progress.value = withTiming(0, {
            duration: ROW_ARRIVE_MS,
            easing: Easing.out(Easing.quad),
          });
          ringScale.value = withDelay(
            ARRIVE_RING_DELAY_MS,
            withSpring(1, { ...HAPPY_SPRING })
          );
        });
        // Uncrop once it is open, so the swipe panels are not clipped.
        arriveTimer.current = setTimeout(() => {
          arriveTimer.current = null;
          setCollapsing(false);
        }, ROW_ARRIVE_MS);
      }
    },
    [arriving, drive]
  );

  const depart = useCallback(() => {
    if (prefersReducedMotion()) return;
    if (arriveTimer.current) {
      clearTimeout(arriveTimer.current);
      arriveTimer.current = null;
    }
    setCollapsing(true);
    drive(({ progress, slidePx, slideScale }) => {
      slidePx.value = 0;
      slideScale.value = 1;
      // The arrival's curve, so a row opening above this one cancels it out.
      progress.value = withTiming(1, {
        duration: ROW_ARRIVE_MS,
        easing: Easing.out(Easing.quad),
      });
    });
  }, [drive]);

  const undepart = useCallback(() => {
    if (arriveTimer.current) clearTimeout(arriveTimer.current);
    if (prefersReducedMotion()) {
      drive(({ progress }) => {
        progress.value = 0;
      });
      setCollapsing(false);
      return;
    }
    drive(({ progress }) => {
      progress.value = withTiming(0, {
        duration: ROW_ARRIVE_MS,
        easing: Easing.out(Easing.quad),
      });
    });
    arriveTimer.current = setTimeout(() => {
      arriveTimer.current = null;
      setCollapsing(false);
    }, ROW_ARRIVE_MS);
  }, [drive]);

  const start = useCallback(() => {
    if (prefersReducedMotion()) return;
    if (arriveTimer.current) {
      clearTimeout(arriveTimer.current);
      arriveTimer.current = null;
    }
    setCollapsing(true);
    drive(({ progress, slidePx, slideScale }) => {
      slidePx.value = TASK_COMPLETE_SLIDE_PX;
      slideScale.value = TASK_COMPLETE_SLIDE_SCALE;
      progress.value = withDelay(
        TASK_COMPLETE_HOLD_MS,
        withTiming(1, {
          duration: TASK_COMPLETE_COLLAPSE_MS,
          easing: Easing.out(Easing.quad),
        })
      );
    });
  }, [drive]);

  const startDelete = useCallback(() => {
    if (prefersReducedMotion()) return;
    if (arriveTimer.current) {
      clearTimeout(arriveTimer.current);
      arriveTimer.current = null;
    }
    setDeleting(true);
    setCollapsing(true);
    drive(({ progress, dim, slidePx, slideScale }) => {
      slidePx.value = TASK_DELETE_SLIDE_PX;
      slideScale.value = TASK_DELETE_SLIDE_SCALE;
      // The dim fills the hold exactly, so the row is at its condemned opacity
      // on the frame the collapse begins rather than jumping to it.
      dim.value = withTiming(1, { duration: TASK_DELETE_HOLD_MS });
      progress.value = withDelay(
        TASK_DELETE_HOLD_MS,
        withTiming(1, {
          duration: TASK_DELETE_COLLAPSE_MS,
          // In rather than out: a row being taken out of the list shouldn't
          // decelerate on the way, the way a completion settling into place does.
          easing: Easing.in(Easing.quad),
        })
      );
    });
  }, [drive]);

  const startMove = useCallback(() => {
    if (prefersReducedMotion()) return;
    setCollapsing(true);
    drive(({ progress, fade, slidePx, slideScale }) => {
      // No travel: the row is not filed and not removed, only moved.
      slidePx.value = 0;
      slideScale.value = 1;
      fade.value = withTiming(1, {
        duration: TASK_MOVE_FADE_MS,
        easing: Easing.out(Easing.quad),
      });
      progress.value = withDelay(
        TASK_MOVE_FADE_MS,
        withTiming(1, {
          duration: TASK_MOVE_COLLAPSE_MS,
          easing: Easing.inOut(Easing.quad),
        })
      );
    });
  }, [drive]);

  const cancel = useCallback(() => {
    setCollapsing(false);
    setDeleting(false);
    waiting.current = [];
    // A row that never animated is already where it belongs.
    const v = values.current;
    if (v) {
      v.progress.value = withTiming(0, { duration: 150 });
      v.dim.value = withTiming(0, { duration: 150 });
      v.fade.value = withTiming(0, { duration: 150 });
      v.ringScale.value = withTiming(1, {
        duration: TASK_COMPLETE_ANTICIPATE_MS,
      });
    }
    // A write that failed gets no celebration.
    if (haloTimer.current) clearTimeout(haloTimer.current);
    setHaloing(0);
    if (sparkTimer.current) clearTimeout(sparkTimer.current);
    setSparking(false);
  }, []);

  const reset = useCallback(() => {
    setCollapsing(false);
    setDeleting(false);
    waiting.current = [];
    const v = values.current;
    if (!v) return;
    v.progress.value = 0;
    v.dim.value = 0;
    v.fade.value = 0;
  }, []);

  const spark = useCallback(() => {
    if (prefersReducedMotion()) return;
    if (sparkTimer.current) clearTimeout(sparkTimer.current);
    setSparking(true);
    // Unmounted once it has run: ten views per row is cheap for half a second
    // and pure waste for the rest of the row's life.
    sparkTimer.current = setTimeout(() => setSparking(false), SPARK_MS);
  }, []);

  const punch = useCallback(() => {
    if (prefersReducedMotion()) return;
    drive(({ ringScale }) => {
      ringScale.value = withSequence(
        withTiming(TASK_COMPLETE_ANTICIPATE_SCALE, {
          duration: TASK_COMPLETE_ANTICIPATE_MS,
        }),
        // The same spring the check uses, so the ring and the mark inside it
        // read as one object rather than two things that happened at once.
        withSpring(1, { damping: 9, stiffness: 260 })
      );
    });
    // A new key per completion, so a second one in quick succession starts its
    // own halo instead of picking up where the last had got to.
    haloCount.current += 1;
    setHaloing(haloCount.current);
    if (haloTimer.current) clearTimeout(haloTimer.current);
    haloTimer.current = setTimeout(() => setHaloing(0), TASK_COMPLETE_HALO_MS);
  }, [drive]);

  // An arriving row is shut from its first frame, which is drawn before the
  // animation is attached. The plain style stays underneath it afterwards; the
  // animated one always wins.
  const style = useMemo(
    () => (arriving ? [SHUT, motion?.style] : motion?.style),
    [arriving, motion]
  );
  const ringStyle = useMemo(
    () => (arriving ? [RING_SMALL, motion?.ringStyle] : motion?.ringStyle),
    [arriving, motion]
  );

  return {
    style,
    motion: engaged ? createElement(RowExitMotion, { arriving, onReady }) : null,
    collapsing,
    deleting,
    onLayout,
    depart,
    undepart,
    start,
    startDelete,
    startMove,
    cancel,
    reset,
    ringStyle,
    haloing,
    punch,
    sparking,
    spark,
  };
}

/**
 * Optimistic completed state for a row whose list drops it on a delay.
 *
 * During the hold the cache still reports the task as open, so the row would
 * render as open through its own completion animation. This overrides that
 * until the real value catches up (or the write fails and it's reverted).
 */
export function useOptimisticCompleted(actual: boolean) {
  const [override, setOverride] = useState<boolean | null>(null);
  const lastActual = useRef(actual);
  // The cache moved — either it caught up with the guess or it contradicted it.
  // Either way the server is now the better answer, so drop the override.
  // Adjusted during render (not in an effect) so the row never paints one frame
  // of stale state. See react.dev "adjusting state when a prop changes".
  if (lastActual.current !== actual) {
    lastActual.current = actual;
    if (override !== null) setOverride(null);
  }
  return [override ?? actual, setOverride] as const;
}
