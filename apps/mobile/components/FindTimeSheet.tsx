/**
 * "Find a time" in the task editor: up to three free slots in the next few
 * days, inside the user's focus hours, from the web app's
 * `/api/calendar/suggest-slots`. Picking one sets the task's scheduled day,
 * time and estimate.
 *
 * The web version is `apps/web/src/components/schedule-button.tsx`. The slots
 * come from the same route, so both platforms suggest the same times. Busy
 * time is the user's Google Calendar when it is connected and their own timed
 * tasks either way, so this works without a calendar too.
 *
 * The body is its own component so the request only runs while the sheet is
 * open: `BottomSheet` renders no children while closed.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { BottomSheet } from './BottomSheet';
import { makeStyles, useColors } from '@/lib/use-theme';
import { suggestSlots } from '@/lib/calendar-actions';
import { slotPatch, type SuggestedSlot } from '@/lib/find-a-time';

export interface SlotPick {
  scheduled_date: string;
  scheduled_time: string;
  duration_minutes: number;
}

export function FindTimeSheet({
  visible,
  taskId,
  durationMinutes,
  onPick,
  onClose,
}: {
  visible: boolean;
  taskId: string;
  durationMinutes: number | null;
  onPick: (pick: SlotPick) => void;
  onClose: () => void;
}) {
  const styles = useStyles();
  return (
    <BottomSheet visible={visible} onClose={onClose} style={styles.sheet}>
      <FindTimeBody
        taskId={taskId}
        durationMinutes={durationMinutes}
        onPick={(p) => {
          onPick(p);
          onClose();
        }}
      />
    </BottomSheet>
  );
}

function slotLabels(slot: SuggestedSlot): { day: string; time: string } {
  const start = new Date(slot.start);
  return {
    day: start.toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }),
    time: start.toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    }),
  };
}

function FindTimeBody({
  taskId,
  durationMinutes,
  onPick,
}: {
  taskId: string;
  durationMinutes: number | null;
  onPick: (pick: SlotPick) => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  const [state, setState] = useState<
    | { kind: 'loading' }
    | { kind: 'error'; message: string }
    | { kind: 'ready'; duration: number; slots: SuggestedSlot[] }
  >({ kind: 'loading' });

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      const res = await suggestSlots(taskId, durationMinutes);
      setState({ kind: 'ready', duration: res.durationMinutes, slots: res.slots });
    } catch (e) {
      setState({
        kind: 'error',
        message: e instanceof Error ? e.message : "Couldn't find a time.",
      });
    }
  }, [taskId, durationMinutes]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <Text style={styles.title}>
        Find a time
        {state.kind === 'ready' ? ` · ${state.duration} min` : ''}
      </Text>
      {state.kind === 'loading' ? (
        <View style={styles.status}>
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : state.kind === 'error' ? (
        <View style={styles.status}>
          <Text style={styles.statusText}>{state.message}</Text>
          <Pressable onPress={() => void load()} hitSlop={8}>
            <Text style={styles.retry}>Retry</Text>
          </Pressable>
        </View>
      ) : state.slots.length === 0 ? (
        <View style={styles.status}>
          <Text style={styles.statusText}>
            No free time in the next five days within your focus hours.
          </Text>
        </View>
      ) : (
        state.slots.map((slot) => {
          const { day, time } = slotLabels(slot);
          return (
            <Pressable
              key={slot.start}
              onPress={() => {
                const patch = slotPatch(slot, state.duration);
                if (patch) onPick(patch);
              }}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
              accessibilityRole="button"
              accessibilityLabel={`${day} at ${time}`}
            >
              <Text style={styles.day}>{day}</Text>
              <Text style={styles.time}>{time}</Text>
            </Pressable>
          );
        })
      )}
    </>
  );
}

const useStyles = makeStyles((c) => ({
  sheet: { paddingHorizontal: 16 },
  title: {
    fontSize: 11,
    fontWeight: '700',
    color: c.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  status: { alignItems: 'center', paddingVertical: 24, gap: 10 },
  statusText: {
    fontSize: 14,
    lineHeight: 20,
    color: c.textMuted,
    textAlign: 'center',
  },
  retry: { fontSize: 14, fontWeight: '600', color: c.accent },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 8,
    borderRadius: 10,
  },
  rowPressed: { backgroundColor: c.accentSoft },
  day: { fontSize: 15, fontWeight: '600', color: c.text },
  time: { fontSize: 15, fontWeight: '600', color: c.accentText },
}));
