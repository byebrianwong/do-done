import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { QUICK_SCHEDULE } from '@do-done/shared';

import { makeStyles, useLift } from '@/lib/use-theme';
import { BottomSheet } from './BottomSheet';
import { QuickScheduleIcon } from './PhosphorIcon';

export interface SheetOption {
  key: string;
  label: string;
  color?: string;
  destructive?: boolean;
  /** A Phosphor name, drawn where a coloured dot would otherwise sit. The
   *  schedule rows carry one; the priority rows keep their dot, which is the
   *  rank's own colour. */
  icon?: string;
}

/** The quick days, for a sheet that reschedules several tasks at once. */
export const SCHEDULE_OPTIONS: SheetOption[] = QUICK_SCHEDULE.map((q) => ({
  key: q.key,
  label: q.label,
  icon: q.icon,
}));

/**
 * A bottom sheet with one tappable row per option: the bulk bar's Schedule and
 * Priority pickers, and "Reschedule all" on Today.
 */
export function OptionSheet({
  visible,
  title,
  options,
  onPick,
  onClose,
}: {
  visible: boolean;
  title: string;
  options: SheetOption[];
  onPick: (key: string) => void;
  onClose: () => void;
}) {
  const styles = useStyles();
  const lift = useLift();
  return (
    <BottomSheet visible={visible} onClose={onClose} style={styles.sheet}>
      <Text style={styles.sheetTitle}>{title}</Text>
      <ScrollView style={styles.sheetList}>
        {options.map((o) => (
          <Pressable
            key={o.key}
            onPress={() => onPick(o.key)}
            accessibilityRole="button"
            style={styles.optionRow}
          >
            {o.icon ? (
              <QuickScheduleIcon icon={o.icon} />
            ) : o.color ? (
              <View style={[styles.optionDot, { backgroundColor: lift(o.color) }]} />
            ) : null}
            <Text
              style={[
                styles.optionLabel,
                o.destructive && styles.optionDestructive,
              ]}
            >
              {o.label}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </BottomSheet>
  );
}

const useStyles = makeStyles((c) => ({
  // BottomSheet draws the grabber, the background and the bottom padding.
  sheet: { paddingHorizontal: 16 },
  sheetTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: c.textFaint,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  sheetList: { maxHeight: 360 },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 13,
    paddingHorizontal: 8,
    borderRadius: 10,
  },
  optionDot: { width: 10, height: 10, borderRadius: 5 },
  optionLabel: { flex: 1, fontSize: 15, fontWeight: '500', color: c.text },
  optionDestructive: { color: c.danger },
}));
