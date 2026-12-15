/**
 * The picture of the garden that Today shows.
 *
 * Today used to run the live 3D scene. three.js computes every frame on the JS
 * thread, about 30ms of it for a 90-day garden on a Mac, so the loop left no JS
 * time for anything else: taps, ticks, scrolling and tab switches all waited
 * behind it for as long as Today was on screen. It also compiled its shaders on
 * every launch, which blocks JS until it is done.
 *
 * So Today shows a saved picture. The scene is drawn only when the garden has
 * changed, which is about once a day, and goes away as soon as it has been
 * photographed. The full garden (`app/garden.tsx`) is still live.
 *
 * This file decides when a new picture is needed and stores it.
 * `GardenStrip` does the drawing.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { GardenState } from '@do-done/shared';

const STORE_KEY = 'garden-picture:v1';
const FILE_PREFIX = 'garden-strip-';

export interface GardenPicture {
  /** What the picture was drawn from. See `pictureKey`. */
  key: string;
  /** Whose garden it is, so one account is never shown another's. */
  seed: number;
  /**
   * The file's name, not its full path. iOS moves the app's folders to a new
   * path on every app update, so a stored path stops working.
   */
  file: string;
}

/** Everything the picture depends on. Equal keys, equal picture. */
export function pictureKey(
  state: Pick<GardenState, 'seed' | 'daysWorked' | 'plants' | 'cherryStage' | 'wilt'>,
  size: { width: number; height: number },
  /** The running bundle. A new one may draw the garden differently. */
  bundle: string
): string {
  return [
    state.seed,
    state.daysWorked,
    state.plants.length,
    state.cherryStage,
    state.wilt,
    Math.round(size.width),
    Math.round(size.height),
    bundle,
  ].join('|');
}

/** The picture this account may be shown, or null. An out-of-date one counts. */
export function pictureFor(picture: GardenPicture | null, seed: number | null): GardenPicture | null {
  return picture && seed !== null && picture.seed === seed ? picture : null;
}

/** How long to wait before drawing the first picture there has ever been. */
export const FIRST_DRAW_DELAY_MS = 800;
/**
 * How long to wait before replacing one. Drawing blocks JS while the shaders
 * compile, and the garden usually changes because a task was just ticked off,
 * so this waits until the burst of work after the tick is over.
 */
export const REDRAW_DELAY_MS = 5000;

export function drawDelay(hasPicture: boolean): number {
  return hasPicture ? REDRAW_DELAY_MS : FIRST_DRAW_DELAY_MS;
}

export function parsePicture(raw: string | null): GardenPicture | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<GardenPicture> | null;
    if (!v || typeof v.key !== 'string' || typeof v.seed !== 'number') return null;
    // Only ever a file this module named: the name becomes part of a path.
    if (typeof v.file !== 'string' || !/^garden-strip-[a-z0-9]+\.png$/.test(v.file)) return null;
    return { key: v.key, seed: v.seed, file: v.file };
  } catch {
    return null;
  }
}

function files(): typeof import('expo-file-system') {
  // Lazy: the module is native, and this bundle reaches builds without it.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('expo-file-system') as typeof import('expo-file-system');
}

/** Where a picture is now, or null when the file system module is missing. */
export function pictureUri(picture: GardenPicture): string | null {
  try {
    const { File, Paths } = files();
    return new File(Paths.cache, picture.file).uri;
  } catch {
    return null;
  }
}

/**
 * The picture in use, kept for the life of the app. Swapping Today for Upcoming
 * and back mounts the strip again, and reading storage each time would show an
 * empty card first. `undefined` until storage has been read.
 */
let current: GardenPicture | null | undefined;

export function currentPicture(): GardenPicture | null | undefined {
  return current;
}

/** The stored picture, or null if there is none or its file has been cleared. */
export async function loadPicture(): Promise<GardenPicture | null> {
  if (current !== undefined) return current;
  let found: GardenPicture | null = null;
  try {
    const picture = parsePicture(await AsyncStorage.getItem(STORE_KEY));
    if (picture) {
      const { File, Paths } = files();
      if (new File(Paths.cache, picture.file).exists) found = picture;
    }
  } catch {
    // No picture, which draws a new one.
  }
  // One saved while this was reading is newer.
  current ??= found;
  return current;
}

/** Keep a snapshot expo-gl has just written, under a name no image cache has seen. */
export async function savePicture(tempUri: string, key: string, seed: number): Promise<GardenPicture> {
  const { File, Paths } = files();
  const file = `${FILE_PREFIX}${Date.now().toString(36)}.png`;
  new File(tempUri).move(new File(Paths.cache, file));
  const picture = { key, seed, file };
  current = picture;
  await AsyncStorage.setItem(STORE_KEY, JSON.stringify(picture));
  return picture;
}

/** Stop using a picture whose file would not load. */
export function forgetPicture(picture: GardenPicture): void {
  if (current?.file === picture.file) current = null;
}

/** Delete a picture that a newer one has replaced on screen. */
export function deletePicture(picture: GardenPicture): void {
  try {
    const { File, Paths } = files();
    const old = new File(Paths.cache, picture.file);
    if (old.exists) old.delete();
  } catch {
    // It is in the cache folder, so the OS clears it when space runs out.
  }
}
