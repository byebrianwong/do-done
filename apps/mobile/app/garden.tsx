import { Pressable, Text, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { gardenCaption, todayLocalISO } from '@do-done/shared';
import { useGarden } from '@/lib/garden';
import { makeStyles, useColors } from '@/lib/use-theme';
import { GardenScene, canDrawGarden } from '@/components/GardenScene';

/**
 * The whole garden, full screen. Drag sideways to turn it.
 *
 * Reached from the Today strip and from `dodone://garden` (the Garden widget
 * opens it). The words come from `gardenCaption`, the same as on web.
 */
export default function GardenScreen() {
  const styles = useStyles();
  const c = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { status, state } = useGarden();
  const caption = state ? gardenCaption(state, todayLocalISO()) : null;

  return (
    <View style={styles.root}>
      <Stack.Screen options={{ headerShown: false }} />
      {state && canDrawGarden() ? (
        <GardenScene state={state} active interactive style={styles.scene} />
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

      <Pressable
        onPress={() => router.back()}
        style={[styles.close, { top: insets.top + 8 }]}
        accessibilityRole="button"
        accessibilityLabel="Close the garden"
        hitSlop={8}
      >
        <Ionicons name="close" size={22} color="#1f2a1a" />
      </Pressable>

      {caption ? (
        <View style={[styles.panel, { paddingBottom: insets.bottom + 18 }]}>
          <Text style={styles.title}>{caption.title}</Text>
          {caption.last ? <Text style={styles.body}>{caption.last}</Text> : null}
          {caption.note ? (
            <Text style={[styles.body, caption.wilting && { color: c.warning }]}>{caption.note}</Text>
          ) : null}
          <Text style={styles.hint}>It grows a little on each day you finish a task. Drag sideways to turn it.</Text>
        </View>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: '#e8efe2' },
  scene: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center', padding: 32 },
  muted: { fontSize: 15, color: '#4c5a44', textAlign: 'center' },
  close: {
    position: 'absolute',
    right: 14,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.85)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  panel: {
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
