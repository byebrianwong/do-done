/**
 * The mobile add control: a plus button in the bottom-right corner of
 * Today / Inbox / Upcoming / All and of a project's screen.
 *
 * The same button, with `onPress` set, adds an item on a list's screen and
 * creates a list or a project on the Lists and Projects tabs, so all four
 * kinds of add are in the same corner.
 *
 * It used to be a full-width text field pinned across the bottom of every
 * list. The field could be typed into where it stood, but that is not what it
 * was doing for anyone: a tap raised the keyboard and grew the card into the
 * composer, which is a button's job, while the idle line spent the whole width
 * of the screen saying "Add a task…" on top of the tasks it was covering. So
 * the trigger is a button now, and the typing happens in the one place it
 * already happened — `dodone://quick-add`, the composer the home-screen
 * widget, the launcher shortcut and the deep link all open.
 *
 * The screen's context rides along as params, so the chips still open
 * pre-filled: a project screen fills Project, Today fills Date, and a project
 * screen still triages what it captures (`status=not_started`). See
 * "Quick-add pre-fills the fields it can guess" in CLAUDE.md.
 *
 * A long press opens that composer straight into recording. The bar carried a
 * mic beside its field, and a control the user has to go looking for is not
 * the same thing — but a voice note is one tap from here, one tap from the
 * composer's own mic, and one from the launcher's "Voice task", which is
 * enough doors for it.
 *
 * **It rides the tab bar.** The bar floats over the screen now and shrinks as
 * you scroll (see `MinimizingTabBar`), so this button can no longer sit a flat
 * 16pt off the bottom of a screen the bar had already shortened — it would be
 * behind the bar. It rests above the *expanded* bar and translates down by
 * exactly what the bar sheds, off the same shared value, so the gap between
 * the two never changes. A transform rather than an animated `bottom`, so the
 * sweep costs no layout.
 *
 * On a screen with no tab bar under it — a pushed project — there is no
 * provider, the progress stays 0, and the button sits in the corner it always
 * did.
 */

import React from 'react';
import { Pressable } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTabBarMinimize } from '@/lib/tab-bar-minimize';
import { TAB_BAR_ROW_HEIGHT, tabRowHeight } from '@/lib/tab-bar-motion';
import { useTaskSelection } from '@/lib/task-selection';
import { makeStyles, useColors } from '@/lib/use-theme';

/** The button's gap from whatever is below it — the bar, or the screen edge. */
const FAB_GAP = 16;

interface QuickAddButtonProps {
  /**
   * Status for the created task. Defaults to `inbox` — a task captured from
   * Today / Upcoming / All is capture, not a commitment, and the screen it was
   * captured on implies nothing about triage. A project screen passes
   * `not_started`, since filing into a project *is* the triage.
   */
  defaultStatus?: 'inbox' | 'not_started';
  /** Pre-file into this project (the project detail screen). */
  projectId?: string;
  /** Pre-schedule for this day (the Today screen passes today). */
  scheduledDate?: string;
  /**
   * Runs instead of opening the shared quick-add composer.
   *
   * The shopping list screen uses this to open its own composer, which stays
   * open for the next item, parses `@store`, and suggests from the pantry.
   * When `onPress` is set, long press does nothing, because the list composer
   * has no voice input.
   */
  onPress?: () => void;
  /** What the button adds, for a screen reader. Defaults to "Add task". */
  accessibilityLabel?: string;
}

export default function QuickAddButton({
  defaultStatus = 'inbox',
  projectId,
  scheduledDate,
  onPress,
  accessibilityLabel = 'Add task',
}: QuickAddButtonProps) {
  const styles = useStyles();
  const c = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const minimize = useTabBarMinimize();
  const selecting = useTaskSelection().isActive;
  // A local stand-in so the animated style below is not a conditional hook.
  // It never moves, which is exactly right where there is no bar.
  const fallback = useSharedValue(0);
  const progress = minimize?.progress ?? fallback;

  const restingBottom = minimize
    ? insets.bottom + TAB_BAR_ROW_HEIGHT + FAB_GAP
    : FAB_GAP;

  const ride = useAnimatedStyle(() => ({
    transform: [
      { translateY: TAB_BAR_ROW_HEIGHT - tabRowHeight(progress.value) },
    ],
  }));

  const open = (voice: boolean) =>
    router.push({
      pathname: '/quick-add',
      params: {
        ...(voice ? { voice: '1' } : {}),
        ...(projectId ? { projectId } : {}),
        ...(scheduledDate ? { scheduledDate } : {}),
        // Only sent when it isn't the default, so the URL says what the screen
        // actually claims about the task rather than restating the default.
        ...(defaultStatus === 'not_started' ? { status: defaultStatus } : {}),
      },
    });

  // The bulk bar takes this corner while tasks are being selected, and used to
  // cover the lower half of the button.
  if (selecting) return null;

  return (
    <Animated.View
      style={[styles.anchor, { bottom: restingBottom }, ride]}
    >
      <Pressable
        testID="quick-add-button"
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={
          onPress ? undefined : 'Long press to dictate a task'
        }
        style={({ pressed }) => [styles.fab, pressed && styles.fabPressed]}
        onPress={onPress ?? (() => open(false))}
        onLongPress={onPress ? undefined : () => open(true)}
        hitSlop={6}
      >
        <Ionicons name="add" size={30} color={c.onAccent} />
      </Pressable>
    </Animated.View>
  );
}


const useStyles = makeStyles((c) => ({
  // The layer that does the moving. `bottom` is set from the safe area and the
  // expanded bar; the transform takes it down as the bar shrinks.
  anchor: {
    position: 'absolute',
    right: 16,
  },
  // Sits just above the tab bar, in the corner the thumb reaches.
  fab: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: c.accentFill,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: c.shadow,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.22,
    shadowRadius: 8,
    elevation: 6,
  },
  fabPressed: {
    opacity: 0.85,
    transform: [{ scale: 0.96 }],
  },
}));
