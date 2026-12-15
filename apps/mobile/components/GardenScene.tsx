import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { PanResponder, PixelRatio, Pressable, StyleSheet, View, type NativeTouchEvent, type StyleProp, type ViewStyle } from 'react-native';
import type { GardenState } from '@do-done/shared';
import * as THREE from 'three';
import { createGardenView, pinchStep, type GardenView, type ViewPoint } from '@do-done/garden-3d';
import { loadGLView, type GardenGL, type GLViewLike } from '@/lib/garden-gl';
import { reduceMotionNow } from '@/lib/reduce-motion';
import { ensureFinalizationRegistry } from '@/lib/finalization-registry-shim';

export interface GardenSceneHandle {
  /** A PNG of the current frame, written to the cache directory. */
  snapshot(): Promise<string | null>;
}

/**
 * The 3D garden on the phone: the same renderer as web, drawn into an expo-gl
 * surface.
 *
 * three.js is a static ES import. `require('three')` would get three's
 * CommonJS build, which calls process.emitWarning at load, and React Native's
 * process has no such function. A dynamic import() hung in Metro's dev
 * server, so the module loads with the screen instead.
 *
 * The animation loop runs only while `active` and not under Reduce Motion.
 * With `interactive`, a horizontal drag turns the garden and two fingers zoom
 * and move it.
 */
export const GardenScene = forwardRef<GardenSceneHandle, {
  state: GardenState;
  active: boolean;
  interactive?: boolean;
  /**
   * Called on a tap that isn't a drag. It lives here, inside the view that
   * drags, because a Pressable around the scene would hold the touch and the
   * scene would never be offered the drag.
   */
  onPress?: () => void;
  /** Zen mode: fit the whole garden and drift slowly. See `setZen` in the renderer. */
  zen?: boolean;
  /**
   * How much of the bottom of the scene something covers, in points. The
   * garden is centred above it. The scene keeps its size either way, because
   * the GL surface is measured once, when it is created.
   */
  bottomInset?: number;
  style?: StyleProp<ViewStyle>;
  /** Called once the first frame is on the surface, e.g. to take a snapshot. */
  onReady?: () => void;
}>(function GardenScene({ state, active, interactive = false, onPress, zen = false, bottomInset = 0, style, onReady }, ref) {
  const GLView = loadGLView();
  const viewRef = useRef<GardenView | null>(null);
  const glRef = useRef<GLViewLike | null>(null);
  const stateRef = useRef(state);
  const activeRef = useRef(active);
  const rafRef = useRef(0);
  const zenRef = useRef(zen);
  const insetRef = useRef(bottomInset);
  stateRef.current = state;
  activeRef.current = active;
  zenRef.current = zen;
  insetRef.current = bottomInset;

  useImperativeHandle(ref, () => ({
    async snapshot() {
      if (!glRef.current || !viewRef.current) return null;
      viewRef.current.render();
      const shot = await glRef.current.takeSnapshotAsync({ format: 'png', result: 'file' });
      return typeof shot.uri === 'string' ? shot.uri : null;
    },
  }));

  const loop = (t: number) => {
    const view = viewRef.current;
    if (!view || !activeRef.current || reduceMotionNow()) return;
    view.frame(t);
    rafRef.current = requestAnimationFrame(loop);
  };

  const onContextCreate = (gl: GardenGL) => {
    ensureFinalizationRegistry();
    const width = gl.drawingBufferWidth;
    const height = gl.drawingBufferHeight;
    // three.js wants a canvas for its size and event hooks. With a context
    // passed in it never draws to it, so a stand-in object is enough.
    const canvas = { width, height, style: {}, clientWidth: width, clientHeight: height, addEventListener() {}, removeEventListener() {} };
    try {
      viewRef.current = createGardenView(THREE, stateRef.current, {
        canvas,
        context: gl,
        width,
        height,
        pixelRatio: 1,
        reduceMotion: reduceMotionNow(),
        onFrame: () => gl.endFrameEXP(),
        // Shadow maps fail on expo-gl (INVALID_OPERATION, nothing drawn). The
        // renderer draws soft round shadows under each plant instead.
        shadows: false,
      });
      viewRef.current.resize(width, height);
      viewRef.current.setBottomInset(PixelRatio.getPixelSizeForLayoutSize(insetRef.current));
      if (zenRef.current) viewRef.current.setZen(true, false);
    } catch (e) {
      console.warn('Garden: the 3D view could not start', e instanceof Error ? e.message : String(e));
      viewRef.current = null;
      return;
    }
    // Draw again over the next two frames. A frame drawn inside
    // onContextCreate can land before the surface is on screen, and with the
    // loop off (Reduce Motion, or a screen not in view) nothing would ever
    // replace it: the garden stayed blank on a cold start.
    requestAnimationFrame(() => {
      viewRef.current?.render();
      requestAnimationFrame(() => {
        viewRef.current?.render();
        onReady?.();
      });
    });
    if (activeRef.current) rafRef.current = requestAnimationFrame(loop);
  };

  // Start and stop the loop as the screen comes and goes.
  useEffect(() => {
    if (active && viewRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(loop);
    }
    return () => cancelAnimationFrame(rafRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  useEffect(() => {
    viewRef.current?.setState(state);
  }, [state]);

  useEffect(() => {
    viewRef.current?.setBottomInset(PixelRatio.getPixelSizeForLayoutSize(bottomInset));
  }, [bottomInset]);

  useEffect(() => {
    viewRef.current?.setZen(zen, !reduceMotionNow());
  }, [zen]);

  useEffect(
    () => () => {
      cancelAnimationFrame(rafRef.current);
      viewRef.current?.dispose();
      viewRef.current = null;
    },
    []
  );

  // The last drag position, or null when the next move should only record it.
  const last = useRef<ViewPoint | null>(null);
  const fingers = useRef<[ViewPoint, ViewPoint] | null>(null);
  const pan = useRef(
    PanResponder.create({
      // Claim two fingers, and one that moves sideways. A vertical swipe still scrolls.
      onMoveShouldSetPanResponder: (e, g) =>
        e.nativeEvent.touches.length === 2 || (Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy)),
      onPanResponderGrant: () => {
        last.current = { x: 0, y: 0 };
        fingers.current = null;
      },
      onPanResponderMove: (e, g) => {
        const { touches } = e.nativeEvent;
        if (touches.length >= 2) {
          const now = fingerPair(touches);
          if (fingers.current) {
            const { factor, from, at } = pinchStep(fingers.current, now);
            viewRef.current?.zoomBy(factor, { from, at });
          }
          fingers.current = now;
          last.current = null;
          return;
        }
        fingers.current = null;
        // The first move after a pinch only records where the finger is.
        // Otherwise lifting one finger would turn the garden by a jump.
        if (last.current) viewRef.current?.rotateBy(g.dx - last.current.x, (g.dy - last.current.y) * 0.5);
        last.current = { x: g.dx, y: g.dy };
      },
      onPanResponderTerminationRequest: () => false,
    })
  ).current;

  if (!GLView) return null;
  return (
    <View style={[styles.box, style]} {...(interactive ? pan.panHandlers : {})}>
      <GLView ref={glRef} style={StyleSheet.absoluteFill} onContextCreate={onContextCreate} />
      {/* Hidden from screen readers: whoever passes onPress also draws a button for it. */}
      {onPress ? <Pressable style={StyleSheet.absoluteFill} onPress={onPress} accessible={false} /> : null}
    </View>
  );
});

/**
 * Two touches in the GL surface's own pixels, always in the same order. The
 * system can list them either way round.
 *
 * locationX is measured from the view that was touched. That is the GL view or
 * the Pressable over it, and both fill the scene.
 */
function fingerPair(touches: NativeTouchEvent[]): [ViewPoint, ViewPoint] {
  const ratio = PixelRatio.get();
  const [a, b] = [...touches]
    .sort((p, q) => Number(p.identifier) - Number(q.identifier))
    .map((t) => ({ x: t.locationX * ratio, y: t.locationY * ratio }));
  return [a, b];
}

/** Whether this build can draw the garden at all. */
export function canDrawGarden(): boolean {
  return loadGLView() !== null;
}

const styles = StyleSheet.create({
  box: { backgroundColor: '#e8efe2', overflow: 'hidden' },
});
