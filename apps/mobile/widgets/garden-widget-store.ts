/**
 * The last picture of the garden, saved for the home-screen widget.
 *
 * Kept apart from `garden-widget.ts` because the widget handler imports it,
 * and the handler runs headless with nothing but what its imports load.
 * AsyncStorage is the one store a cold widget update can already read.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { GardenWidgetData } from './GardenWidget';

const KEY = 'garden-widget:v1';

export async function readGardenWidgetData(): Promise<GardenWidgetData | null> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<GardenWidgetData>;
    if (typeof v.image !== 'string' || typeof v.title !== 'string') return null;
    return {
      image: v.image,
      width: Number(v.width) || 0,
      height: Number(v.height) || 0,
      title: v.title,
      note: typeof v.note === 'string' ? v.note : null,
      wilting: v.wilting === true,
    };
  } catch {
    return null;
  }
}

export async function writeGardenWidgetData(data: GardenWidgetData): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify(data));
}

/** Forget the picture on sign-out, so the next account's widget starts empty. */
export async function clearGardenWidgetData(): Promise<void> {
  await AsyncStorage.removeItem(KEY);
}
