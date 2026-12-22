import React from 'react';
import { Text, View } from 'react-native';
import { BaseButton } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';

import { usePopOnChange } from '@/lib/use-happy-pop';
import { makeStyles, useColors } from '@/lib/use-theme';

/**
 * How a list names one of its sections, on every mobile list screen.
 *
 * The label was 12px, weight 700, uppercase, letter-spaced, in grey — which
 * failed at its one job: it was quieter than the 15px near-black titles below
 * it, so the eye read the rows and skipped the thing naming them. Sentence case
 * at 14px in the title colour is louder than the rows without being bigger.
 *
 * Four screens share these styles: the grouped list, Today, Upcoming and
 * Completed. They were four copies of the same StyleSheet before, which is how
 * a section comes to be named one way on one screen and another on the next.
 *
 * **The background must stay opaque.** These headers are sticky now, so a
 * transparent one lets rows scroll through the words instead of under them.
 * `background` is the screen's own colour, which makes a pinned header read as
 * part of the list rather than as a floating bar.
 *
 * A hook, because the colours follow the system scheme. Call it at the top of
 * the component that draws the header.
 */
export const useSectionHeaderStyles = makeStyles((c) => ({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: c.background,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 8,
  },
  text: {
    fontSize: 14,
    fontWeight: '600',
    color: c.text,
    letterSpacing: -0.1,
    flexShrink: 1,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  /**
   * The date after "Today" or "Tomorrow". `textTertiary` rather than
   * `textMuted`: on this band's light background, gray-500 measures under
   * 4.5:1 at 14px.
   */
  date: { fontWeight: '400', color: c.textTertiary },
}));

/** A YYYY-MM-DD day the way a section header writes it: "Tue, Dec 1". */
export function headerDayLabel(iso: string): string {
  return new Date(iso + 'T00:00:00').toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

const useCountStyles = makeStyles((c) => ({
  pill: {
    borderRadius: 999,
    backgroundColor: c.fillStrong,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  text: {
    fontSize: 11,
    fontWeight: '500',
    // textTertiary, not the textMuted sublines use: on this pill's own
    // background gray-500 measures 3.9:1, under the bar for 11px text.
    color: c.textTertiary,
    fontVariant: ['tabular-nums'],
  },
}));

/**
 * The count beside a section's name.
 *
 * A pill rather than "(6)", so it reads as a quantity attached to the label
 * rather than as part of the sentence, and `tabular-nums` so a "12" sits where
 * a "6" did. Matches web's on purpose: the same list on two devices should not
 * count differently.
 */
export function SectionCount({ value }: { value: number }) {
  // Bumps when the number changes, so a tick or an add visibly lands in the
  // section's total. Mounting does not bump. See `lib/happy-motion.ts`.
  const popStyle = usePopOnChange(value, 'count');
  const countStyles = useCountStyles();
  return (
    <Animated.View style={[countStyles.pill, popStyle]}>
      <Text style={countStyles.text}>{value}</Text>
    </Animated.View>
  );
}

/**
 * The tappable row of a collapsible section header. Tapping it opens or closes
 * the section.
 *
 * This must not be a React Native `Pressable`. On Android, a `Pressable`
 * inside a pinned sticky header could not be tapped. React Native pins the
 * header with a transform that runs on the native side. When the finger moves
 * even slightly during a tap, Android re-checks what was tapped in JS, using
 * the header's position *before* it was pinned. The tap then went to the row
 * underneath, and the section never opened or closed. Headers that were not
 * pinned worked, which is why it only failed once the list was scrolled.
 *
 * `BaseButton` is gesture-handler's button. It finds its target from the
 * native views as they are drawn, so it hits the pinned header where it is on
 * screen. It does not set `disallowInterruption`, so a drag that starts on a
 * header still scrolls the list.
 *
 * Verified on the iOS simulator only. There is no Android emulator on the
 * machine this was written on, so the Android fix is checked on a device.
 */
export function SectionHeaderButton({
  collapsed,
  onToggle,
  children,
}: {
  collapsed: boolean;
  /** Leave undefined when the section cannot be toggled. */
  onToggle?: () => void;
  children: React.ReactNode;
}) {
  const sectionHeaderStyles = useSectionHeaderStyles();
  const c = useColors();
  return (
    <BaseButton
      style={sectionHeaderStyles.container}
      enabled={onToggle != null}
      onPress={onToggle}
      rippleColor={c.scheme === 'dark' ? 'rgba(255,255,255,0.08)' : 'rgba(17,24,39,0.06)'}
      accessible
      accessibilityRole="button"
      accessibilityState={{ expanded: !collapsed, disabled: onToggle == null }}
    >
      {children}
    </BaseButton>
  );
}

/**
 * A word at the right of a section header that acts on the whole section, such
 * as "Reschedule all". Put it beside the `SectionHeaderButton`, inside a
 * `SectionHeaderRow`. A `BaseButton` for the reason given above.
 */
export function SectionHeaderAction({
  label,
  onPress,
}: {
  label: string;
  onPress: () => void;
}) {
  const styles = useActionStyles();
  const c = useColors();
  return (
    <BaseButton
      style={styles.action}
      onPress={onPress}
      rippleColor={c.scheme === 'dark' ? 'rgba(255,255,255,0.08)' : 'rgba(17,24,39,0.06)'}
      accessible
      accessibilityRole="button"
    >
      <Text style={styles.actionLabel}>{label}</Text>
    </BaseButton>
  );
}

export function SectionHeaderRow({
  children,
  action,
}: {
  children: React.ReactNode;
  action: React.ReactNode;
}) {
  const styles = useActionStyles();
  return (
    <View style={styles.row}>
      <View style={styles.main}>{children}</View>
      {action}
    </View>
  );
}

const useActionStyles = makeStyles((c) => ({
  row: { flexDirection: 'row', alignItems: 'stretch', backgroundColor: c.background },
  main: { flex: 1 },
  // 48dp tall. The padding matches the header's own, so the two labels sit on
  // one line.
  action: {
    minHeight: 48,
    justifyContent: 'center',
    paddingTop: 6,
    paddingHorizontal: 16,
  },
  actionLabel: { fontSize: 14, fontWeight: '600', color: c.accentText },
}));
