/**
 * Keeping the Garden widget's picture up to date.
 *
 * A widget can't run 3D, so the app draws the garden off to one side while
 * it's open, saves a PNG, and asks the launcher to redraw the widget with it.
 * `GardenWidgetSnapshot` does the drawing; this file decides when a new
 * picture is needed and stores it.
 *
 * A new picture is taken only when something the widget shows has changed:
 * days worked, the wilt, the cherry, or the widget's size. A garden with no
 * widget on the home screen takes none.
 */
import React from 'react';
import { Platform } from 'react-native';
import type { GardenCaption, GardenState } from '@do-done/shared';
import { IS_EXPO_GO } from '@/lib/runtime';
import { GARDEN_WIDGET, type GardenWidgetData } from '@/widgets/GardenWidget';
import { clearGardenWidgetData, readGardenWidgetData, writeGardenWidgetData } from '@/widgets/garden-widget-store';

export interface WidgetSize {
  width: number;
  height: number;
}

/** Everything the picture and its words depend on. Equal keys, equal widget. */
export function snapshotKey(state: GardenState, caption: GardenCaption, size: WidgetSize): string {
  return [
    state.daysWorked,
    state.plants.length,
    state.cherryStage,
    state.wilt,
    caption.title,
    caption.wilting ? caption.note : '',
    Math.round(size.width),
    Math.round(size.height),
  ].join('|');
}

/** The file a picture is saved under. A new name each time, so no launcher shows a cached copy. */
export function snapshotFileName(key: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `garden-widget-${(h >>> 0).toString(36)}.png`;
}

let lastKey: string | null = null;

/**
 * The size of the Garden widget on the home screen, or null when there isn't
 * one (or this isn't an Android build with the widget library).
 */
export async function placedGardenWidgetSize(): Promise<WidgetSize | null> {
  if (Platform.OS !== 'android' || IS_EXPO_GO) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getWidgetInfo } = require('react-native-android-widget') as typeof import('react-native-android-widget');
    const placed = await getWidgetInfo(GARDEN_WIDGET);
    const first = placed[0];
    if (!first) return null;
    return { width: first.width || 250, height: first.height || 150 };
  } catch {
    return null;
  }
}

/** Whether a picture for this key still needs taking. */
export function needsSnapshot(key: string): boolean {
  return key !== lastKey;
}

/**
 * Store a picture the app just took and redraw the widget with it.
 *
 * The PNG is moved from the cache into the documents directory under a name
 * of its own, and the previous one is deleted, so a stale picture never
 * outlives the one that replaced it.
 */
export async function saveGardenSnapshot(
  tempUri: string,
  size: WidgetSize,
  caption: GardenCaption,
  key: string
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { File, Paths } = require('expo-file-system') as typeof import('expo-file-system');
  const target = new File(Paths.document, snapshotFileName(key));
  if (target.exists) target.delete();
  new File(tempUri).move(target);

  const previous = await readGardenWidgetData();
  const data: GardenWidgetData = {
    image: target.uri,
    width: size.width,
    height: size.height,
    title: caption.title,
    note: caption.note,
    wilting: caption.wilting,
  };
  await writeGardenWidgetData(data);
  if (previous && previous.image !== target.uri) {
    try {
      const old = new File(previous.image);
      if (old.exists) old.delete();
    } catch {
      // A picture we can't delete is a few hundred kilobytes, not a failure.
    }
  }
  lastKey = key;
  await redrawGardenWidget(data);
}

/** Ask the launcher to redraw the widget from the stored picture. */
export async function redrawGardenWidget(data?: GardenWidgetData | null): Promise<void> {
  if (Platform.OS !== 'android' || IS_EXPO_GO) return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { requestWidgetUpdate } = require('react-native-android-widget') as typeof import('react-native-android-widget');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { GardenWidget } = require('@/widgets/GardenWidget') as typeof import('@/widgets/GardenWidget');
    const stored = data === undefined ? await readGardenWidgetData() : data;
    await requestWidgetUpdate({
      widgetName: GARDEN_WIDGET,
      renderWidget: (info) => React.createElement(GardenWidget, { data: stored, width: info.width, height: info.height }),
      widgetNotFound: () => {},
    });
  } catch {
    // Not on the home screen, or the native module is missing.
  }
}

/** On sign-out: forget the picture and show the empty widget. */
export async function resetGardenWidget(): Promise<void> {
  lastKey = null;
  try {
    const previous = await readGardenWidgetData();
    await clearGardenWidgetData();
    if (previous) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { File } = require('expo-file-system') as typeof import('expo-file-system');
      const old = new File(previous.image);
      if (old.exists) old.delete();
    }
  } catch {
    // Best effort: the next sign-in overwrites it anyway.
  }
  await redrawGardenWidget(null);
}
