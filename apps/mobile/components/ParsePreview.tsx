/**
 * Live preview of what the natural-language parser extracted from a quick-add
 * string, so the user can trust the parse before submitting (Phase 3.1).
 * Shown above the quick-add composer's card as the user types; renders nothing
 * until the parser finds at least one piece of structured metadata.
 */

import React, { useMemo } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Animated, {
  FadeIn,
  FadeOut,
  LinearTransition,
} from 'react-native-reanimated';
import { QUICK_ADD_LAYOUT_MS } from '@/lib/quick-add-motion';
import { makeStyles, useColors, useLift } from '@/lib/use-theme';
import { parseTaskInput } from '@do-done/task-engine';
import {
  PRIORITY_CONFIG,
  formatDuration,
  type ProjectRef,
} from '@do-done/shared';
import { PRIORITY_COLORS } from './TaskEditModalV2';

function dateLabel(iso: string): string {
  const d = new Date(iso + 'T00:00:00');
  return d.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

type ChipSpec = {
  key: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  color: string;
};

export default function ParsePreview({
  text,
  omitChipFields = false,
  projects,
}: {
  text: string;
  /**
   * Drop When / Priority / Estimate from the preview. Set it on surfaces that
   * already expose those as chips, so the preview only echoes what the chips
   * don't cover (deadline, tags, recurrence).
   */
  omitChipFields?: boolean;
  /**
   * The same list the host's absorber matches `#name` against — without it the
   * preview would call a project token a tag while the create files it as a
   * project.
   */
  projects?: readonly ProjectRef[];
}) {
  const styles = useStyles();
  const c = useColors();
  const lift = useLift();
  // Recurrence keeps its own cyan so it reads apart from the indigo chips.
  const repeatColor = c.info;
  const chips = useMemo<ChipSpec[]>(() => {
    const trimmed = text.trim();
    if (!trimmed) return [];
    const parsed = parseTaskInput(trimmed, undefined, { projects });
    const out: ChipSpec[] = [];

    if (parsed.project_id && parsed.project) {
      out.push({
        key: 'project',
        icon: 'folder-outline',
        label: parsed.project,
        color: c.accentText,
      });
    }

    if (!omitChipFields && parsed.scheduled_date) {
      out.push({
        key: 'scheduled',
        icon: 'calendar-outline',
        label: `${dateLabel(parsed.scheduled_date)}${parsed.scheduled_time ? ` ${parsed.scheduled_time}` : ''}`,
        color: c.accentText,
      });
    }
    if (parsed.deadline_date) {
      out.push({
        key: 'deadline',
        icon: 'flag-outline',
        label: `by ${dateLabel(parsed.deadline_date)}${parsed.deadline_time ? ` ${parsed.deadline_time}` : ''}`,
        color: c.warning,
      });
    }
    if (!omitChipFields && parsed.priority) {
      out.push({
        key: 'pri',
        icon: 'flag',
        label: PRIORITY_CONFIG[parsed.priority].label,
        color: lift(PRIORITY_COLORS[parsed.priority]),
      });
    }
    if (!omitChipFields && parsed.duration_minutes) {
      out.push({
        key: 'dur',
        icon: 'time-outline',
        label: formatDuration(parsed.duration_minutes),
        color: c.accentText,
      });
    }
    if (parsed.recurrence_rule) {
      out.push({
        key: 'rec',
        icon: 'repeat',
        label: 'Repeats',
        color: repeatColor,
      });
    }
    for (const tag of parsed.tags ?? []) {
      out.push({
        key: `tag-${tag}`,
        icon: 'pricetag-outline',
        label: `#${tag}`,
        color: c.accentText,
      });
    }
    return out;
  }, [text, omitChipFields, projects, c, lift, repeatColor]);

  if (chips.length === 0) return null;

  // Fades in and out as the parse finds or loses something, rather than
  // popping above the card mid-word.
  return (
    <Animated.View
      entering={FadeIn.duration(160)}
      exiting={FadeOut.duration(120)}
      layout={LinearTransition.duration(QUICK_ADD_LAYOUT_MS)}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.row}
      >
        {chips.map((chip) => (
          <View key={chip.key} style={styles.chip}>
            <Ionicons name={chip.icon} size={12} color={chip.color} />
            <Text style={[styles.chipLabel, { color: chip.color }]}>{chip.label}</Text>
          </View>
        ))}
      </ScrollView>
    </Animated.View>
  );
}

const useStyles = makeStyles((c) => ({
  row: {
    gap: 6,
    paddingHorizontal: 4,
    paddingBottom: 8,
    alignItems: 'center',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: c.accentSoft,
    borderRadius: 999,
    paddingVertical: 4,
    paddingHorizontal: 9,
  },
  chipLabel: {
    fontSize: 12,
    fontWeight: '700',
  },
}));
