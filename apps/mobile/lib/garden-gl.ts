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
import type { ViewProps } from 'react-native';

/** The part of expo-gl's context the garden uses. */
export type GardenGL = WebGL2RenderingContext & { endFrameEXP(): void };

export interface GLViewLike {
  takeSnapshotAsync(options?: { format?: 'png' | 'jpeg'; result?: 'file' | 'base64'; compress?: number }): Promise<{ uri: string | Blob; width: number; height: number }>;
}

export type GLViewComponent = ComponentType<
  ViewProps & { onContextCreate: (gl: GardenGL) => void; ref?: React.Ref<GLViewLike> }
>;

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
