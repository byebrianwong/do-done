import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { gardenCaption, todayLocalISO } from '@do-done/shared';
import { useGarden } from '@/lib/garden';
import { makeStyles } from '@/lib/use-theme';
import { GardenScene, canDrawGarden } from './GardenScene';

/**
 * The garden as a strip at the top of Today. A tap opens the full garden.
 *
 * Absent on a build without expo-gl (an older install that got this bundle
 * over OTA). A failed read shows one muted line rather than an empty strip,
 * so an outage never looks like a garden that died.
 */
export function GardenStrip({ active }: { active: boolean }) {
  const styles = useStyles();
  const router = useRouter();
  const { status, state } = useGarden();
  if (!canDrawGarden()) return null;
  if (status === 'error') return <Text style={styles.error}>Couldn&apos;t load your garden.</Text>;
  if (!state) return <View style={[styles.card, styles.placeholder]} />;

  const caption = gardenCaption(state, todayLocalISO());
  return (
    <Pressable
      onPress={() => router.push('/garden')}
      style={styles.card}
      accessibilityRole="button"
      accessibilityLabel={`Garden. ${caption.title}. ${caption.note ?? ''} Opens the garden.`}
    >
      <GardenScene state={state} active={active} style={styles.scene} />
      <View style={styles.caption} pointerEvents="none">
        <Text style={styles.title}>{caption.title}</Text>
        {caption.wilting && caption.note ? <Text style={styles.wilt}>{caption.note}</Text> : null}
      </View>
    </Pressable>
  );
}

const useStyles = makeStyles((c) => ({
  card: {
    height: 160,
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 4,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#e8efe2',
  },
  placeholder: { opacity: 0.6 },
  scene: { flex: 1 },
  caption: {
    position: 'absolute',
    left: 10,
    bottom: 10,
    right: 10,
    alignItems: 'flex-start',
    gap: 4,
  },
  title: {
    fontSize: 13,
    fontWeight: '600',
    color: '#1f2a1a',
    backgroundColor: 'rgba(255,255,255,0.82)',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    overflow: 'hidden',
  },
  wilt: {
    fontSize: 12,
    color: '#7a4a0e',
    backgroundColor: 'rgba(255,248,235,0.9)',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 10,
    overflow: 'hidden',
  },
  error: {
    fontSize: 13,
    color: c.textMuted,
    marginHorizontal: 16,
    marginTop: 12,
  },
}));
