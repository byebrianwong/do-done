/**
 * A screen title that says there is another view behind it.
 *
 * Two of the four tabs hold two views, and only the one you are on is named —
 * printing both would spend the width of the header on a word you are not
 * looking at. So the title is followed by a small tinted circle carrying two
 * arrows, and tapping either the word or the circle swaps.
 *
 * Two arrows rather than the other view's icon: a calendar beside "Today"
 * reads as "pick a date" and a star beside "Upcoming" reads as "favourite", and
 * both of those are real actions in this app. Arrows can only mean switch.
 *
 * The glyph turns over when you use it, so the swap has a direction and the two
 * views read as two sides of one thing rather than two destinations. The title
 * remounts with the view it sits in, so the angle it turns from is remembered
 * at module level (`lastGlyphAngle` in `lib/swap-motion.ts`): the new title
 * starts where the old one stopped and turns to its own angle.
 */
import React, { useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { reduceMotionNow } from '@/lib/reduce-motion';
import { makeStyles, useColors } from '@/lib/use-theme';
import {
  SWAP_GLYPH_MS,
  glyphTurn,
  lastGlyphAngle,
  rememberGlyphAngle,
  type SwapTab,
} from '@/lib/swap-motion';
import { HEADER_BUTTON_SIZE, HEADER_MAX_FONT_SCALE } from '@/components/ScreenHeader';
import { useShownMode } from '@/components/SwapView';
import {
  toggleAgendaMode,
  toggleTasksMode,
  useViewMode,
} from '@/lib/view-mode';

interface Props {
  /** Which tab's glyph this is; each remembers its own angle. */
  tab: SwapTab;
  /** The view you are on. The other one is never named. */
  label: string;
  /** True on the second of the pair, which is what turns the glyph over. */
  flipped: boolean;
  onSwap: () => void;
  /** What the swap goes to, for screen readers — the one place it is spelled. */
  swapsTo: string;
}

export function SwapTitle({ tab, label, flipped, onSwap, swapsTo }: Props) {
  const styles = useStyles();
  const c = useColors();
  // Read once, at mount: where the previous title left the glyph.
  const angle = useSharedValue(
    (() => {
      const turn = glyphTurn({
        previous: lastGlyphAngle(tab),
        flipped,
        reduceMotion: reduceMotionNow(),
      });
      return turn.animate ? turn.from : turn.angle;
    })()
  );

  useEffect(() => {
    const turn = glyphTurn({
      previous: lastGlyphAngle(tab),
      flipped,
      reduceMotion: reduceMotionNow(),
    });
    if (turn.animate) {
      angle.value = withTiming(turn.to, {
        duration: SWAP_GLYPH_MS,
        easing: Easing.out(Easing.cubic),
      });
      rememberGlyphAngle(tab, turn.to);
    } else {
      // Already drawn at this angle, or still turning towards it: an effect
      // that runs again must not cut a turn short.
      if (lastGlyphAngle(tab) !== turn.angle) angle.value = turn.angle;
      rememberGlyphAngle(tab, turn.angle);
    }
  }, [tab, flipped, angle]);

  const glyphStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${angle.value}deg` }],
  }));

  return (
    // The word and the arrows are one button. The arrows alone were a 28px
    // target, and the word beside them looked like part of the same control.
    <Pressable
      onPress={onSwap}
      accessibilityRole="button"
      accessibilityLabel={`${label}. Switch to ${swapsTo}`}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <Text
        style={styles.title}
        numberOfLines={1}
        maxFontSizeMultiplier={HEADER_MAX_FONT_SCALE}
      >
        {label}
      </Text>
      <View style={styles.pill}>
        <Animated.View style={glyphStyle}>
          <Ionicons name="swap-horizontal" size={18} color={c.accentText} />
        </Animated.View>
      </View>
    </Pressable>
  );
}

const useStyles = makeStyles((c) => ({
  row: {
    flexShrink: 1,
    height: HEADER_BUTTON_SIZE,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: { flexShrink: 1, fontSize: 24, fontWeight: '700', color: c.text },
  pill: {
    width: 30,
    height: 30,
    borderRadius: 15,
    // One step up from `accentSoft` (indigo-50): at this size on the same grey
    // the lighter tint stops reading as a control at all.
    backgroundColor: c.accentSoftStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.7 },
}));

/**
 * The Agenda tab's title. Reads the mode itself so each of the two views it
 * fronts stays a one-line change from what it was.
 *
 * On the timeline the same two halves are named for their range: "Day" and
 * "3 days". "Today" would be wrong there as soon as the day view is swiped to
 * another day, and the date row under the title already says which days.
 */
export function AgendaTitle() {
  const { agenda, agendaLayout } = useViewMode();
  // The view this title sits in, not the store: see `useShownMode`. The agenda
  // tab's shown mode is the agenda mode, with `:timeline` on the timeline.
  const shown = useShownMode() ?? (agendaLayout === 'timeline' ? `${agenda}:timeline` : agenda);
  const today = shown.startsWith('today');
  const timeline = shown.endsWith(':timeline');
  const names = timeline ? (['Day', '3 days'] as const) : (['Today', 'Upcoming'] as const);
  return (
    <SwapTitle
      tab="agenda"
      label={today ? names[0] : names[1]}
      flipped={!today}
      swapsTo={today ? names[1] : names[0]}
      onSwap={toggleAgendaMode}
    />
  );
}

/** The Tasks tab's title: All ⟷ Inbox. */
export function TasksTitle() {
  const { tasks } = useViewMode();
  const all = (useShownMode() ?? tasks) === 'all';
  return (
    <SwapTitle
      tab="tasks"
      label={all ? 'All' : 'Inbox'}
      flipped={!all}
      swapsTo={all ? 'Inbox' : 'All'}
      onSwap={toggleTasksMode}
    />
  );
}
