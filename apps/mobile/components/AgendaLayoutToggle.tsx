/**
 * The header button that switches the Agenda tab between lists and the
 * timeline.
 *
 * It shows where it goes, not where you are: a clock on the lists, a list on
 * the timeline. The title already names the view you are on.
 */
import React from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { useColors } from '@/lib/use-theme';
import { toggleAgendaLayout, useViewMode } from '@/lib/view-mode';

export function AgendaLayoutToggle() {
  const { agendaLayout } = useViewMode();
  const timeline = agendaLayout === 'timeline';
  const c = useColors();
  return (
    <Pressable
      onPress={toggleAgendaLayout}
      hitSlop={8}
      style={({ pressed }) => [styles.btn, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={timeline ? 'Show as list' : 'Show as timeline'}
    >
      <Ionicons
        name={timeline ? 'list-outline' : 'time-outline'}
        size={22}
        color={c.accent}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: { padding: 4 },
  pressed: { opacity: 0.6 },
});
