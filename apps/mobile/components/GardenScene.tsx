import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import {
  AppState,
  PanResponder,
  PixelRatio,
  Pressable,
  StyleSheet,
  View,
  type AppStateStatus,
  type NativeTouchEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import type { GardenState } from '@do-done/shared';
import * as THREE from 'three';
import { createGardenView, pinchStep, type GardenView, type ViewPoint } from '@do-done/garden-3d';
import { createFramePacer, type FramePacer } from '@/lib/garden-frames';
import { glDrawn, loadGLView, type GardenGL, type GLViewLike } from '@/lib/garden-gl';
import { reduceMotionNow, useReduceMotion } from '@/lib/reduce-motion';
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
 *
 * Every draw goes through the pacer (`lib/garden-frames.ts`), which records a
 * frame only once the last one has been drawn. A new state, a drag, a pinch or
 * zen mode changes the scene at once and asks the pacer for a frame.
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
  const zenRef = useRef(zen);
  const insetRef = useRef(bottomInset);
  const pacerRef = useRef<FramePacer | null>(null);
  const reduceMotion = useReduceMotion();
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
        autoDraw: false,
      });
      viewRef.current.resize(width, height);
      viewRef.current.setBottomInset(PixelRatio.getPixelSizeForLayoutSize(insetRef.current));
      if (zenRef.current) viewRef.current.setZen(true, false);
    } catch (e) {
      console.warn('Garden: the 3D view could not start', e instanceof Error ? e.message : String(e));
      viewRef.current = null;
      return;
    }
    // Draw the first two frames whatever happens. With the loop off (Reduce
    // Motion, or a screen not in view) nothing else would draw again, and a
    // first frame can land before the surface is on screen: the garden stayed
    // blank on a cold start.
    let first = 0;
    const pacer = createFramePacer({
      draw: (t, animate) => {
        try {
          if (animate) viewRef.current?.frame(t);
          else viewRef.current?.render();
        } catch (e) {
          // The first frame compiles the shaders, so a device that can't run
          // them fails here rather than above.
          pacer.dispose();
          console.warn('Garden: a frame could not be drawn', e instanceof Error ? e.message : String(e));
        }
      },
      drawn: async () => {
        await glDrawn(gl);
        if (first >= 2) return;
        first++;
        if (first === 1) pacer.invalidate();
        else onReady?.();
      },
      requestFrame: requestAnimationFrame,
      cancelFrame: cancelAnimationFrame,
    });
    // A new context replaces the old one when Android recreates the surface.
    pacerRef.current?.dispose();
    pacerRef.current = pacer;
    pacer.setPaused(isAway(AppState.currentState));
    pacer.setLooping(activeRef.current && !reduceMotionNow());
    pacer.invalidate();
  };

  // Start and stop the loop as the screen comes and goes.
  useEffect(() => {
    pacerRef.current?.setLooping(active && !reduceMotion);
  }, [active, reduceMotion]);

  // Record nothing while the app is away. On iOS expo-gl stops running its
  // queue then, so frames would pile up until the app came back, and a shader
  // compile would block JS until it did.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => pacerRef.current?.setPaused(isAway(next)));
    return () => sub.remove();
  }, []);

  useEffect(() => {
    viewRef.current?.setState(state);
    pacerRef.current?.invalidate();
  }, [state]);

  useEffect(() => {
    viewRef.current?.setBottomInset(PixelRatio.getPixelSizeForLayoutSize(bottomInset));
    pacerRef.current?.invalidate();
  }, [bottomInset]);

  useEffect(() => {
    viewRef.current?.setZen(zen, !reduceMotionNow());
    pacerRef.current?.invalidate();
  }, [zen]);

  useEffect(
    () => () => {
      pacerRef.current?.dispose();
      pacerRef.current = null;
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
            pacerRef.current?.invalidate();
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
        pacerRef.current?.invalidate();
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

/** In the background, or on iOS behind the app switcher or Control Center. */
function isAway(status: AppStateStatus): boolean {
  return status === 'background' || status === 'inactive';
}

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
