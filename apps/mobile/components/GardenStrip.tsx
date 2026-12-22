import { useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { gardenCaption, gardenSeed, todayLocalISO, type GardenState } from '@do-done/shared';
import { useAccount } from '@/lib/account-store';
import { useGarden } from '@/lib/garden';
import { loadGLView } from '@/lib/garden-gl';
import {
  currentPicture,
  deletePicture,
  drawDelay,
  forgetPicture,
  loadPicture,
  pictureFor,
  pictureKey,
  pictureUri,
  savePicture,
  type GardenPicture,
} from '@/lib/garden-picture';
import { bundleId } from '@/lib/bundle-id';
import { makeStyles, useColors } from '@/lib/use-theme';
import type { GardenSceneHandle } from './GardenScene';

const PICTURE_WIDTH = 112;
const PICTURE_HEIGHT = 72;

/**
 * The garden as a row at the top of Today. A tap opens the full garden.
 *
 * It was a 160dp banner. With a few overdue tasks and the day's events under
 * it, the first task that could be ticked off started below the middle of the
 * screen. A small picture beside the words says the same thing in half the
 * height.
 *
 * It is a picture, not the live scene. See `lib/garden-picture.ts` for why.
 *
 * Absent on a build without expo-gl (an older install that got this bundle
 * over OTA). A failed read shows one muted line rather than an empty strip,
 * so an outage never looks like a garden that died.
 */
export function GardenStrip({ active }: { active: boolean }) {
  const styles = useStyles();
  const c = useColors();
  const router = useRouter();
  const { status, state } = useGarden();
  const userId = useAccount().session?.user.id;
  if (loadGLView() === null) return null;
  if (status === 'error') return <Text style={styles.error}>Couldn&apos;t load your garden.</Text>;

  // The last picture is drawn before the days have been read, so a launch
  // opens on the garden rather than on an empty card.
  const seed = state?.seed ?? (userId ? gardenSeed(userId) : null);
  const caption = state ? gardenCaption(state, todayLocalISO()) : null;
  return (
    <Pressable
      onPress={() => router.push('/garden')}
      style={styles.card}
      accessibilityRole="button"
      accessibilityLabel={
        // Some captions end in a full stop and some do not.
        ['Garden', caption?.title, caption?.note, 'Opens the garden']
          .filter((part): part is string => !!part)
          .map((part) => `${part.replace(/\.$/, '')}.`)
          .join(' ')
      }
    >
      <View style={styles.picture}>
        <GardenStill state={state} seed={seed} active={active} />
      </View>
      <View style={styles.caption}>
        {caption ? (
          <>
            <Text style={styles.title} numberOfLines={2}>
              {caption.title}
            </Text>
            {caption.wilting && caption.note ? (
              <Text style={styles.wilt} numberOfLines={2}>
                {caption.note}
              </Text>
            ) : null}
          </>
        ) : null}
      </View>
      <Ionicons name="chevron-forward" size={18} color={c.textFaint} />
    </Pressable>
  );
}

/**
 * The garden's picture, and the one-off drawing of a new one.
 *
 * Three layers, bottom to top: the 3D scene while a picture is being taken, the
 * picture on show, and a newer picture that is still loading. Each is removed
 * only once the one above it is on screen, so the strip never goes blank.
 */
function GardenStill({ state, seed, active }: { state: GardenState | null; seed: number | null; active: boolean }) {
  // undefined until storage has been read, so a picture is not drawn again
  // just because the stored one has not arrived yet.
  const [latest, setLatest] = useState<GardenPicture | null | undefined>(currentPicture);
  const [shown, setShown] = useState<GardenPicture | null>(null);
  const [drawing, setDrawing] = useState<{ state: GardenState; key: string } | null>(null);
  // A key that could not be photographed. Its scene stays up as a still.
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const sceneRef = useRef<GardenSceneHandle>(null);

  useEffect(() => {
    let cancelled = false;
    void loadPicture().then((p) => {
      if (!cancelled) setLatest((now) => now ?? p);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const mine = pictureFor(latest ?? null, seed);
  const mineShown = pictureFor(shown, seed);
  const key = state
    ? pictureKey(state, { width: PICTURE_WIDTH, height: PICTURE_HEIGHT }, bundleId())
    : null;
  const stale = latest !== undefined && key !== null && mine?.key !== key && drawing?.key !== key && failedKey !== key;
  const hasPicture = mine !== null;

  useEffect(() => {
    if (!stale || !active || !state || !key) return;
    const timer = setTimeout(() => setDrawing({ state, key }), drawDelay(hasPicture));
    return () => clearTimeout(timer);
    // `state` is a new object after every re-read of the days. `key` says
    // whether the garden changed, so only that restarts the wait.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stale, active, key, hasPicture]);

  async function photograph(job: { state: GardenState; key: string }) {
    try {
      const uri = await sceneRef.current?.snapshot();
      if (!uri) throw new Error('no snapshot');
      setLatest(await savePicture(uri, job.key, job.state.seed));
    } catch {
      setFailedKey(job.key);
    }
  }

  function onPictureLoaded(picture: GardenPicture) {
    if (shown?.file === picture.file) return;
    if (shown) deletePicture(shown);
    setShown(picture);
    setDrawing((job) => (job?.key === picture.key ? null : job));
  }

  const layers = mineShown && mineShown.file !== mine?.file ? [mineShown, mine] : [mine];
  const Scene = drawing ? loadScene() : null;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {Scene && drawing ? (
        <Scene
          key={drawing.key}
          ref={sceneRef}
          state={drawing.state}
          active={false}
          style={StyleSheet.absoluteFill}
          onReady={() => void photograph(drawing)}
        />
      ) : null}
      {layers.map((picture) => {
        const uri = picture && failedKey !== key ? pictureUri(picture) : null;
        if (!picture || !uri) return null;
        return (
          <Image
            key={picture.file}
            source={{ uri }}
            style={StyleSheet.absoluteFill}
            resizeMode="cover"
            // Android fades images in by default, from nothing.
            fadeDuration={0}
            onLoad={() => onPictureLoaded(picture)}
            // The OS may clear the cache folder at any time. Draw it again.
            onError={() => {
              forgetPicture(picture);
              setLatest((now) => (now?.file === picture.file ? null : now));
            }}
          />
        );
      })}
    </View>
  );
}

/** three.js and the renderer, loaded only when there is something to draw. */
function loadScene() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return (require('./GardenScene') as typeof import('./GardenScene')).GardenScene;
}

const useStyles = makeStyles((c) => ({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingRight: 12,
    marginHorizontal: 16,
    marginTop: 8,
    marginBottom: 4,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: c.surface,
  },
  // The scene's own background, so the card is not white while a picture loads.
  picture: {
    width: PICTURE_WIDTH,
    height: PICTURE_HEIGHT,
    backgroundColor: '#e8efe2',
  },
  caption: { flex: 1, gap: 2 },
  title: { fontSize: 14, fontWeight: '600', color: c.text },
  wilt: { fontSize: 12, color: c.textMuted },
  error: {
    fontSize: 13,
    color: c.textMuted,
    marginHorizontal: 16,
    marginTop: 12,
  },
}));
