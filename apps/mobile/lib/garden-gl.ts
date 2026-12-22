/**
 * expo-gl, if this build has it.
 *
 * expo-gl is a native module, so it reaches a phone only with a fresh
 * `eas build`. This bundle also goes out over OTA to builds that predate it,
 * where importing it at the top of a file would crash the app at launch. So
 * it is required lazily inside a try, the same way `connectivity-watch.ts`
 * loads NetInfo. On an older build the garden simply doesn't appear.
 */
import type { ComponentType } from 'react';
import { Platform, type ViewProps } from 'react-native';
import { createBlockingFence } from './garden-frames';

/** The part of expo-gl's context the garden uses. */
export type GardenGL = WebGL2RenderingContext & {
  endFrameEXP(): void;
  /** Blocks JS until expo-gl has run every call recorded so far. */
  flushEXP(): void;
};

export interface GLViewLike {
  takeSnapshotAsync(options?: { format?: 'png' | 'jpeg'; result?: 'file' | 'base64'; compress?: number }): Promise<{ uri: string | Blob; width: number; height: number }>;
}

export type GLViewComponent = ComponentType<
  ViewProps & { onContextCreate: (gl: GardenGL) => void; ref?: React.Ref<GLViewLike> }
> & {
  takeSnapshotAsync(gl: GardenGL, options: { rect: { x: number; y: number; width: number; height: number } }): Promise<unknown>;
};

let cached: GLViewComponent | null | undefined;

export function loadGLView(): GLViewComponent | null {
  if (cached !== undefined) return cached;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-gl') as { GLView?: GLViewComponent };
    cached = mod.GLView ?? null;
  } catch {
    cached = null;
  }
  return cached;
}

const fences = new WeakMap<GardenGL, () => Promise<void>>();

/**
 * Resolves once expo-gl has drawn everything recorded so far on this context.
 *
 * expo-gl has no call for this. WebGL's own `fenceSync` is not implemented
 * there, so each platform uses the one thing that works on it:
 *
 * - **iOS:** ask for a snapshot with no size. expo-gl queues the request behind
 *   the drawing, then rejects it before reading a pixel or writing a file. The
 *   rejection is the answer. `flushEXP` is not safe here: expo-gl stops
 *   running its queue the moment the app resigns active, so a blocking call
 *   made just then would hold JS until the user came back, and nothing that
 *   runs on going to the background would run.
 * - **Android:** `flushEXP`, after sleeping for about as long as a frame takes.
 *   Its queue keeps running in the background, so the call always returns. The
 *   snapshot trick would crash there, on a bitmap with no size.
 */
export function glDrawn(gl: GardenGL): Promise<void> {
  if (Platform.OS === 'ios') {
    const done = () => {};
    return loadGLView()?.takeSnapshotAsync(gl, { rect: { x: 0, y: 0, width: 0, height: 0 } }).then(done, done) ?? Promise.resolve();
  }
  let fence = fences.get(gl);
  if (!fence) {
    fence = createBlockingFence({
      flush: () => gl.flushEXP(),
      now: () => performance.now(),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    });
    fences.set(gl, fence);
  }
  return fence();
}
