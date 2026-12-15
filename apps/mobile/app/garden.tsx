import { useCallback, useEffect, useState } from 'react';
import { BackHandler, Pressable, Text, View } from 'react-native';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import Animated, {
  ReduceMotion,
  SlideInDown,
  SlideOutDown,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { gardenCaption, todayLocalISO } from '@do-done/shared';
import { useGarden } from '@/lib/garden';
import { makeStyles, useColors } from '@/lib/use-theme';
import { GardenScene, canDrawGarden } from '@/components/GardenScene';

/** How far the one button left in zen mode fades once it has been seen. */
const QUIET_OPACITY = 0.45;

/**
 * The whole garden, full screen. Drag sideways to turn it, pinch to zoom.
 *
 * Reached from the Today strip and from `dodone://garden` (the Garden widget
 * opens it). The words come from `gardenCaption`, the same as on web.
 *
 * Tapping the garden, or the expand button, enters zen mode: the words, the
 * close button and the status bar go, and the garden moves to the middle of
 * the screen. One quiet button stays to bring them back. A tap anywhere and
 * Android's back button do the same.
 */
export default function GardenScreen() {
  const styles = useStyles();
  const c = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { status, state } = useGarden();
  const [zen, setZen] = useState(false);
  const [panelHeight, setPanelHeight] = useState(0);
  const caption = state ? gardenCaption(state, todayLocalISO()) : null;
  const drawn = !!state && canDrawGarden();

  useFocusEffect(
    useCallback(() => {
      if (!zen) return;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        setZen(false);
        return true;
      });
      return () => sub.remove();
    }, [zen])
  );

  const quiet = useSharedValue(1);
  useEffect(() => {
    quiet.value = zen ? withDelay(2500, withTiming(QUIET_OPACITY, { duration: 800 })) : withTiming(1, { duration: 200 });
  }, [zen, quiet]);
  const quietStyle = useAnimatedStyle(() => ({ opacity: quiet.value }));

  return (
    <View style={styles.root}>
      <Stack.Screen options={{ headerShown: false }} />
      <StatusBar style="dark" hidden={zen} animated />
      {drawn ? (
        <GardenScene
          state={state}
          active
          interactive
          onPress={() => setZen((z) => !z)}
          zen={zen}
          bottomInset={panelHeight}
          style={styles.scene}
        />
      ) : (
        <View style={[styles.scene, styles.center]}>
          <Text style={styles.muted}>
            {status === 'error'
              ? "Couldn't load your garden. It's still there; this is a reading problem."
              : !canDrawGarden()
                ? 'This version of the app can’t draw the garden yet. It arrives with the next app update.'
                : ''}
          </Text>
        </View>
      )}

      <Animated.View style={[styles.buttons, { top: insets.top + 8 }, quietStyle]} pointerEvents="box-none">
        {drawn ? (
          <Pressable
            onPress={() => setZen((z) => !z)}
            style={styles.button}
            accessibilityRole="button"
            accessibilityLabel={zen ? 'Show the garden’s details' : 'Show only the garden'}
            hitSlop={8}
          >
            <Ionicons name={zen ? 'contract' : 'expand'} size={20} color="#1f2a1a" />
          </Pressable>
        ) : null}
        {zen ? null : (
          <Pressable
            onPress={() => router.back()}
            style={styles.button}
            accessibilityRole="button"
            accessibilityLabel="Close the garden"
            hitSlop={8}
          >
            <Ionicons name="close" size={22} color="#1f2a1a" />
          </Pressable>
        )}
      </Animated.View>

      {caption && !zen ? (
        <Animated.View
          entering={panelHeight ? SlideInDown.duration(320).reduceMotion(ReduceMotion.System) : undefined}
          exiting={SlideOutDown.duration(320).reduceMotion(ReduceMotion.System)}
          onLayout={(e) => setPanelHeight(e.nativeEvent.layout.height)}
          style={[styles.panel, { paddingBottom: insets.bottom + 18 }]}
        >
          <Text style={styles.title}>{caption.title}</Text>
          {caption.last ? <Text style={styles.body}>{caption.last}</Text> : null}
          {caption.note ? (
            <Text style={[styles.body, caption.wilting && { color: c.warning }]}>{caption.note}</Text>
          ) : null}
          <Text style={styles.hint}>
            It grows a little on each day you finish a task. Drag sideways to turn it, pinch to zoom in, or tap it to see only the garden.
          </Text>
        </Animated.View>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: '#e8efe2' },
  scene: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center', padding: 32 },
  muted: { fontSize: 15, color: '#4c5a44', textAlign: 'center' },
  buttons: { position: 'absolute', right: 14, flexDirection: 'row', gap: 10 },
  button: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.85)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  panel: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: c.surface,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingHorizontal: 20,
    paddingTop: 16,
    gap: 4,
  },
  title: { fontSize: 18, fontWeight: '700', color: c.text },
  body: { fontSize: 15, color: c.textSecondary },
  hint: { fontSize: 13, color: c.textMuted, marginTop: 6 },
}));
