import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { gardenCaption, todayLocalISO, type GardenState } from '@do-done/shared';
import { useGarden } from '@/lib/garden';
import {
  needsSnapshot,
  placedGardenWidgetSize,
  saveGardenSnapshot,
  snapshotKey,
  type WidgetSize,
} from '@/lib/garden-widget';
import { loadGLView } from '@/lib/garden-gl';
import type { GardenSceneHandle } from './GardenScene';

interface Job {
  state: GardenState;
  size: WidgetSize;
  key: string;
}

/**
 * Draws the garden for the home-screen widget, out of sight, whenever what the
 * widget shows has changed.
 *
 * Mounted once at the root. It renders nothing until there is a Garden widget
 * on the home screen and a new picture to take. Then it mounts a GL surface
 * at the widget's size, invisible and untouchable, takes one snapshot after
 * the first frame, saves it, and unmounts again. Android only, since only
 * Android has the widget.
 */
export function GardenWidgetSnapshot() {
  const { state } = useGarden();
  const [job, setJob] = useState<Job | null>(null);
  const sceneRef = useRef<GardenSceneHandle>(null);
  const busy = useRef(false);

  useEffect(() => {
    if (!state || loadGLView() === null || busy.current) return;
    let cancelled = false;
    void placedGardenWidgetSize().then((size) => {
      if (cancelled || !size) return;
      const key = snapshotKey(state, gardenCaption(state, todayLocalISO()), size);
      if (!needsSnapshot(key)) return;
      busy.current = true;
      setJob({ state, size, key });
    });
    return () => {
      cancelled = true;
    };
  }, [state]);

  if (!job) return null;
  // Required here rather than imported: this component is mounted at the root,
  // and the import would load three.js on every launch.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { GardenScene } = require('./GardenScene') as typeof import('./GardenScene');

  const onReady = () => {
    // One more frame so shadows and the first draw have landed.
    requestAnimationFrame(async () => {
      try {
        const uri = await sceneRef.current?.snapshot();
        if (uri) await saveGardenSnapshot(uri, job.size, gardenCaption(job.state, todayLocalISO()), job.key);
      } catch {
        // The widget keeps its last picture. The next garden change tries again.
      } finally {
        busy.current = false;
        setJob(null);
      }
    });
  };

  return (
    <View pointerEvents="none" style={[styles.offstage, { width: job.size.width, height: job.size.height }]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <GardenScene ref={sceneRef} state={job.state} active={false} style={StyleSheet.absoluteFill} onReady={onReady} />
    </View>
  );
}

const styles = StyleSheet.create({
  // On screen but invisible and behind everything: some Android GL surfaces
  // never draw when they are positioned off the screen entirely.
  offstage: { position: 'absolute', left: 0, top: 0, opacity: 0.01, zIndex: -1 },
});
