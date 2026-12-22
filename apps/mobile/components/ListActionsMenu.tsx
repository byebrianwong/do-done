import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';

import { hapticLight } from '@/lib/haptics';
import { useTaskSelection } from '@/lib/task-selection';
import { makeStyles, useColors } from '@/lib/use-theme';
import { setAgendaLayout } from '@/lib/view-mode';
import { BottomSheet, useRunAfterDismiss } from './BottomSheet';
import { HeaderButton } from './ScreenHeader';

export interface ListAction {
  key: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
  /**
   * The action swaps out the screen this menu is on. The sheet is part of that
   * screen, so it runs once the sheet has finished closing. Run at once, the
   * sheet would vanish in one frame.
   */
  replacesScreen?: boolean;
}

/**
 * Switch the Agenda tab between lists and the timeline.
 *
 * This was a button in the title bar. The app remembers the choice, so it is
 * made rarely, and full-size buttons left no room for a fourth one there.
 */
export const SHOW_AS_TIMELINE: ListAction = {
  key: 'layout',
  label: 'Show as timeline',
  icon: 'time-outline',
  onPress: () => setAgendaLayout('timeline'),
  replacesScreen: true,
};
export const SHOW_AS_LIST: ListAction = {
  key: 'layout',
  label: 'Show as list',
  icon: 'list-outline',
  onPress: () => setAgendaLayout('list'),
  replacesScreen: true,
};

interface Props {
  /** This screen's own rows, such as "Edit project". */
  actions?: ListAction[];
  /**
   * Whether the menu offers "Select tasks". Off on a screen with no task rows
   * to select: the Lists and Projects tabs, and the timeline.
   */
  canSelect?: boolean;
  /** On the Completed screen itself, which leaves out the way to it. */
  onCompleted?: boolean;
}

/**
 * The ⋯ button in a title bar.
 *
 * **Every ⋯ menu ends with Completed and Settings.** They are built in here, not
 * passed by each screen. Each screen used to list its own, and they had drifted:
 * Today offered both, All offered Completed, and Upcoming and Inbox offered
 * neither. Settings could only be reached from Today and the timeline.
 *
 * It is also the way into multi-select. Selection used to be entered by holding
 * a row, which is the gesture reordering has to have, so the row paid for that
 * with a permanent grab handle.
 *
 * The menu opens as a bottom sheet rather than a popover anchored under the
 * button: every other menu in the app does, an anchored panel would have to
 * know the header's height on two different kinds of header, and the sheet
 * lands under the thumb rather than at the far top corner of the screen.
 */
export function ListActionsMenu({
  actions = [],
  canSelect = true,
  onCompleted = false,
}: Props) {
  const styles = useStyles();
  const c = useColors();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const selection = useTaskSelection();

  /**
   * The row's action, held until this sheet has actually gone.
   *
   * On iOS a `Modal` presented while another is still dismissing never appears
   * — no error, the row just does nothing. Every action here used to navigate,
   * so nothing hit it; "Edit project" opens a sheet, and did nothing at all.
   *
   * `onDismiss` is iOS-only, which is also where the problem is, so Android
   * keeps running the action inline rather than waiting for a callback that
   * will never fire. `useRunAfterDismiss` holds that rule.
   */
  const { runAfterDismiss, onDismiss } = useRunAfterDismiss();
  const afterClose = useRef<(() => void) | null>(null);

  const screenRows: ListAction[] = [
    ...(canSelect
      ? [
          {
            key: 'select',
            label: 'Select tasks',
            icon: 'checkmark-circle-outline' as const,
            onPress: () => selection.begin(),
          },
        ]
      : []),
    ...actions,
  ];
  const appRows: ListAction[] = [
    ...(onCompleted
      ? []
      : [
          {
            key: 'completed',
            label: 'Completed',
            icon: 'checkmark-done-circle-outline' as const,
            onPress: () => router.push('/completed' as never),
          },
        ]),
    {
      key: 'settings',
      label: 'Settings',
      icon: 'settings-outline',
      onPress: () => router.push('/settings' as never),
    },
  ];

  const renderRow = (a: ListAction) => (
    <Pressable
      key={a.key}
      accessibilityRole="button"
      onPress={() => {
        // Dismiss first: arming selection mounts the bulk bar, and a modal
        // still on screen would sit over the rows it wants tapped.
        setOpen(false);
        hapticLight();
        if (a.replacesScreen) afterClose.current = a.onPress;
        else runAfterDismiss(a.onPress);
      }}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
    >
      <Ionicons name={a.icon} size={20} color={c.textTertiary} />
      <Text style={styles.rowLabel}>{a.label}</Text>
    </Pressable>
  );

  return (
    <>
      <HeaderButton
        icon="ellipsis-horizontal"
        label="More actions"
        onPress={() => setOpen(true)}
      />

      <BottomSheet
        visible={open}
        onClose={() => setOpen(false)}
        // Nothing is queued when the sheet is dismissed by its backdrop, so
        // this is a no-op on the ordinary way out.
        onDismiss={onDismiss}
        onClosed={() => {
          const run = afterClose.current;
          afterClose.current = null;
          run?.();
        }}
        style={styles.sheet}
      >
        {screenRows.map(renderRow)}
        {/* The rows above act on this screen. The ones below leave it. */}
        {screenRows.length > 0 ? <View style={styles.divider} /> : null}
        {appRows.map(renderRow)}
      </BottomSheet>
    </>
  );
}

const useStyles = makeStyles((c) => ({
  // BottomSheet draws the grabber, the background and the bottom padding.
  sheet: { paddingHorizontal: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 14,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  rowPressed: { backgroundColor: c.fill },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 4,
    marginHorizontal: 12,
    backgroundColor: c.border,
  },
  rowLabel: { flex: 1, fontSize: 16, fontWeight: '500', color: c.text },
}));
