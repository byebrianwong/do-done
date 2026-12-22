/**
 * The title bar on the tab screens, and the buttons every title bar uses.
 *
 * Today, Upcoming, All, Inbox and the timeline each had their own copy. The
 * buttons were 30dp boxes, 4dp apart, with 8dp of `hitSlop`, so neighbouring
 * targets overlapped. React Native gives an overlap to the later sibling: a tap
 * on the right edge of the timeline button opened Search, and one on the right
 * edge of Search opened the menu.
 *
 * So a header button is as big as the target it needs and has no `hitSlop`.
 * Buttons placed side by side then cannot overlap. Keep it that way:
 * `lib/screen-header.test.ts` checks it.
 */
import React from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { makeStyles, useColors } from '@/lib/use-theme';

/** Material asks for 48dp. iOS asks for 44pt, and its native bar is 44 tall. */
export const HEADER_BUTTON_SIZE = Platform.OS === 'ios' ? 44 : 48;
const HEADER_ICON_SIZE = 24;
const BAR_HEIGHT = 56;
/** The screen's side padding, which the title and the last icon line up with. */
const EDGE = 16;
/** The empty space between a button's icon and its edge. */
const BUTTON_INSET = (HEADER_BUTTON_SIZE - HEADER_ICON_SIZE) / 2;

/**
 * How far text in a title bar may grow. The bar has a fixed height and shares
 * its width with the buttons, so past this the title would be cut off.
 */
export const HEADER_MAX_FONT_SCALE = 1.3;

/**
 * One icon in a title bar. `label` is what a screen reader says, and it is
 * required because the button has no text of its own.
 */
export function HeaderButton({
  icon,
  label,
  onPress,
  changed = false,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  /** Draws a dot on the icon: this control is not at its default. */
  changed?: boolean;
}) {
  const styles = useStyles();
  const c = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      <Ionicons name={icon} size={HEADER_ICON_SIZE} color={c.accent} />
      {changed ? <View style={styles.dot} /> : null}
    </Pressable>
  );
}

/** The Display button, which marks a view whose settings were changed. */
export function DisplayButton({
  isDefault,
  onPress,
}: {
  isDefault: boolean;
  onPress: () => void;
}) {
  return (
    <HeaderButton
      icon="options-outline"
      label={isDefault ? 'Display' : 'Display, changed'}
      changed={!isDefault}
      onPress={onPress}
    />
  );
}

/** A word in a title bar, such as "Put away", as tall as the icons beside it. */
export function HeaderTextButton({
  label,
  onPress,
}: {
  label: string;
  onPress: () => void;
}) {
  const styles = useStyles();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.textButton, pressed && styles.pressed]}
    >
      <Text
        style={styles.textButtonLabel}
        numberOfLines={1}
        maxFontSizeMultiplier={HEADER_MAX_FONT_SCALE}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * The buttons at the right of a native stack header (`headerRight`).
 *
 * The negative margin lines the last icon up with the 16dp edge below it. The
 * button itself reaches closer to the edge of the screen.
 */
export function HeaderActions({ children }: { children: React.ReactNode }) {
  const styles = useStyles();
  return <View style={styles.nativeActions}>{children}</View>;
}

/** The bar itself: a title on the left, the screen's buttons on the right. */
export function ScreenHeader({
  title,
  children,
}: {
  /** A word, or a control such as `AgendaTitle` that draws its own. */
  title: React.ReactNode;
  children?: React.ReactNode;
}) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingTop: insets.top }]}>
      <View style={styles.row}>
        <View style={styles.titleSlot}>
          {typeof title === 'string' ? <HeaderTitle>{title}</HeaderTitle> : title}
        </View>
        <View style={styles.actions}>{children}</View>
      </View>
    </View>
  );
}

export function HeaderTitle({ children }: { children: string }) {
  const styles = useStyles();
  return (
    <Text
      style={styles.title}
      numberOfLines={1}
      maxFontSizeMultiplier={HEADER_MAX_FONT_SCALE}
      accessibilityRole="header"
    >
      {children}
    </Text>
  );
}

const useStyles = makeStyles((c) => ({
  bar: { backgroundColor: c.background },
  row: {
    height: BAR_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: EDGE,
    paddingRight: EDGE - BUTTON_INSET,
  },
  titleSlot: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  title: { flexShrink: 1, fontSize: 24, fontWeight: '700', color: c.text },
  actions: { flexDirection: 'row', alignItems: 'center' },
  nativeActions: {
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: -BUTTON_INSET,
  },
  button: {
    width: HEADER_BUTTON_SIZE,
    height: HEADER_BUTTON_SIZE,
    borderRadius: HEADER_BUTTON_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { backgroundColor: c.accentSoftStrong },
  dot: {
    position: 'absolute',
    top: BUTTON_INSET - 2,
    right: BUTTON_INSET - 2,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: c.accent,
  },
  textButton: {
    height: HEADER_BUTTON_SIZE,
    borderRadius: HEADER_BUTTON_SIZE / 2,
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
  textButtonLabel: { fontSize: 15, fontWeight: '600', color: c.accent },
}));
