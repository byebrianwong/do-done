/**
 * The card that is up while a voice note is being recorded.
 *
 * Three things on screen, and each is answering a question the user would
 * otherwise have to guess at: a level meter ("is it hearing me?"), a clock
 * ("how long have I got?") and the transcript as it lands ("did it get that
 * right?"). A recorder that shows only a red dot leaves all three unanswered
 * until it's too late to do anything about them.
 *
 * It is a plain card, not a `Modal`. Every quick-add surface it appears on is
 * keyboard-anchored, and an Android `Modal` opens a new window and drops the
 * IME — the same reason the chip popovers in `QuickAddFields` are inline.
 * Hosts position it; this component only draws.
 */

import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import Animated, {
  FadeIn,
  FadeOut,
  LinearTransition,
  useAnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";
import {
  formatRecordingTime,
  VOICE_MAX_DURATION_MS,
  VOICE_WARN_REMAINING_MS,
} from "@do-done/shared";
import type { VoiceCapture } from "@/lib/voice-capture";
import {
  METER_BAR_COUNT,
  METER_BAR_MIN,
  QUICK_ADD_LAYOUT_MS,
  meterBarHeight,
  recordingElapsed,
} from "@/lib/quick-add-motion";
import { makeStyles, useColors } from "@/lib/use-theme";

/** Line height of the dictated note's text. */
const NOTE_LINE_HEIGHT = 18;

/** The dictated note shows six lines, then scrolls. */
const NOTE_MAX_HEIGHT = NOTE_LINE_HEIGHT * 6;

/** How often the clock re-reads the time. Fine enough for a 0:0x readout. */
const CLOCK_TICK_MS = 200;

/**
 * One bar of the level meter. Its height follows the shared level on the UI
 * thread, so a reading moves the bar without a React render.
 */
function MeterBar({
  index,
  level,
  active,
}: {
  index: number;
  level: SharedValue<number>;
  active: boolean;
}) {
  const styles = useStyles();
  const c = useColors();
  const style = useAnimatedStyle(() => ({
    height: active ? meterBarHeight(index, level.value) : METER_BAR_MIN,
  }));
  return (
    <Animated.View
      style={[
        styles.bar,
        { backgroundColor: active ? c.accent : c.borderStrong },
        style,
      ]}
    />
  );
}

function LevelMeter({
  level,
  active,
}: {
  level: SharedValue<number>;
  active: boolean;
}) {
  const styles = useStyles();
  return (
    <View style={styles.meter} accessibilityElementsHidden importantForAccessibility="no">
      {Array.from({ length: METER_BAR_COUNT }, (_, i) => (
        <MeterBar key={i} index={i} level={level} active={active} />
      ))}
    </View>
  );
}

/**
 * Elapsed time for the clock, ticking only while recording.
 *
 * The tick lives here rather than in `useVoiceCapture` so that it re-renders
 * this card and nothing else. When recording stops the clock holds its last
 * value, which is what it showed before.
 */
function useRecordingClock(startedAt: number, recording: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!recording) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(t);
  }, [recording, startedAt]);
  return startedAt ? recordingElapsed(startedAt, now) : 0;
}

interface VoiceRecorderProps {
  voice: VoiceCapture;
  /** Shown while the note is being uploaded after the recording stops. */
  busy?: boolean;
  /** Discard the recording and close. */
  onCancel: () => void;
}

export default function VoiceRecorder({
  voice,
  busy = false,
  onCancel,
}: VoiceRecorderProps) {
  const styles = useStyles();
  const c = useColors();
  const elapsedMs = useRecordingClock(voice.startedAt, voice.recording);
  const remaining = VOICE_MAX_DURATION_MS - elapsedMs;
  const nearlyUp = remaining <= VOICE_WARN_REMAINING_MS;

  return (
    <View style={styles.card}>
      <View style={styles.headRow}>
        <View style={styles.dot} />
        <Text style={[styles.clock, nearlyUp && styles.clockWarn]}>
          {formatRecordingTime(elapsedMs)}
        </Text>
        {nearlyUp ? (
          <Text style={styles.remaining}>
            {formatRecordingTime(Math.max(remaining, 0))} left
          </Text>
        ) : null}
        <View style={styles.spacer} />
        <LevelMeter level={voice.level} active={voice.recording} />
      </View>

      <Text
        style={[styles.transcript, !voice.transcript && styles.transcriptEmpty]}
        numberOfLines={4}
      >
        {voice.transcript || "Listening…"}
      </Text>

      {voice.error ? <Text style={styles.error}>{voice.error}</Text> : null}

      <View style={styles.actions}>
        <Pressable
          testID="voice-cancel"
          style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
          onPress={onCancel}
          disabled={busy}
          hitSlop={4}
        >
          <Text style={styles.secondaryText}>Cancel</Text>
        </Pressable>
        <Pressable
          testID="voice-done"
          style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
          onPress={voice.stop}
          disabled={busy || !voice.recording}
          hitSlop={4}
        >
          {busy ? (
            <ActivityIndicator size="small" color={c.onAccent} />
          ) : (
            <>
              <Ionicons name="checkmark" size={16} color={c.onAccent} />
              <Text style={styles.primaryText}>Done</Text>
            </>
          )}
        </Pressable>
      </View>
    </View>
  );
}

/**
 * What a finished dictation left behind, shown on the quick-add surfaces while
 * the task is still being composed.
 *
 * Both halves need saying. The description is the part of the transcript that
 * did not go into the title, and the recording is a file that exists but has
 * nowhere to live until the task is submitted — without the pill there is no
 * evidence at all that audio is about to be attached, and a user who cleared
 * the text would reasonably assume they had cleared the recording too.
 */
export function DictatedNote({
  description,
  pending,
  error,
  onClear,
}: {
  description: string;
  pending: boolean;
  error: string | null;
  onClear: () => void;
}) {
  const styles = useStyles();
  const c = useColors();
  if (!description && !pending && !error) return null;

  // Fades rather than popping: it sits inside the quick-add card, which
  // animates its own height around it (`layout` on the card).
  return (
    <Animated.View
      style={styles.note}
      entering={FadeIn.duration(160)}
      exiting={FadeOut.duration(120)}
      layout={LinearTransition.duration(QUICK_ADD_LAYOUT_MS)}
    >
      <View style={styles.noteHead}>
        <Ionicons name="mic" size={13} color={c.accentText} />
        <Text style={styles.noteLabel}>
          {pending ? "Voice note will be attached" : "Dictated"}
        </Text>
        <View style={styles.spacer} />
        <Pressable
          onPress={onClear}
          hitSlop={10}
          accessibilityLabel="Discard the dictated note"
        >
          <Text style={styles.noteClear}>×</Text>
        </Pressable>
      </View>
      {description ? (
        // Scrolls past NOTE_MAX_HEIGHT instead of cutting off with an
        // ellipsis. A long dictation puts most of its words here, and a
        // three-line clamp hid them until the task was opened in the editor.
        // "handled" lets a tap inside the note land without dropping the
        // keyboard first.
        <ScrollView
          style={styles.noteScroll}
          keyboardShouldPersistTaps="handled"
          persistentScrollbar
        >
          <Text style={styles.noteBody}>{description}</Text>
        </ScrollView>
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </Animated.View>
  );
}

const useStyles = makeStyles((c) => ({
  card: {
    backgroundColor: c.surfaceRaised,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: c.accentSoft,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 10,
    gap: 10,
  },
  headRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  dot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: c.danger,
  },
  clock: {
    fontSize: 15,
    fontWeight: "700",
    color: c.text,
    // Tabular figures: without them the clock jitters sideways every tick.
    fontVariant: ["tabular-nums"],
  },
  clockWarn: { color: c.warning },
  remaining: { fontSize: 11, fontWeight: "600", color: c.warning },
  spacer: { flex: 1 },

  meter: { flexDirection: "row", alignItems: "center", gap: 3, height: 30 },
  bar: { width: 3, borderRadius: 2 },

  transcript: { fontSize: 15, lineHeight: 21, color: c.text },
  transcriptEmpty: { color: c.textFaint },
  error: { fontSize: 12, color: c.danger },

  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
  secondary: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: c.fill,
  },
  // textTertiary rather than textMuted: it sits on a fill.
  secondaryText: { fontSize: 13, fontWeight: "600", color: c.textTertiary },
  primary: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: c.accentFill,
    minWidth: 88,
    justifyContent: "center",
  },
  primaryText: { fontSize: 13, fontWeight: "700", color: c.onAccent },
  pressed: { opacity: 0.8 },

  note: {
    backgroundColor: c.accentSoft,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 4,
  },
  noteHead: { flexDirection: "row", alignItems: "center", gap: 6 },
  noteLabel: { fontSize: 11, fontWeight: "700", color: c.accentText },
  noteClear: { fontSize: 17, lineHeight: 18, color: c.accentBorder },
  noteScroll: { maxHeight: NOTE_MAX_HEIGHT },
  noteBody: { fontSize: 13, lineHeight: NOTE_LINE_HEIGHT, color: c.textSecondary },
}));
