import React from 'react';
import { FlexWidget, ImageWidget, OverlapWidget, TextWidget } from 'react-native-android-widget';
import type { ImageWidgetSource } from 'react-native-android-widget';

/** What the app saved for the widget the last time it drew the garden. */
export interface GardenWidgetData {
  /** A file:// PNG in the app's documents. */
  image: string;
  /** The size it was drawn at, in dp. */
  width: number;
  height: number;
  title: string;
  /** Shown only while wilting, so the home screen says how to bring it back. */
  note: string | null;
  wilting: boolean;
}

export const GARDEN_WIDGET = 'Garden';

/** The mist colour the scene is drawn on, so the edges never show. */
const FOG = '#e8efe2';

/**
 * The garden on the home screen.
 *
 * A widget can't run 3D, so this shows the last picture the app drew of the
 * garden, saved by `GardenWidgetSnapshot` while the app was open. It only
 * changes when the app runs: a garden that starts wilting while DoDone stays
 * closed shows it on the next launch.
 *
 * With no picture yet it says what to do, rather than drawing an empty cell.
 */
export function GardenWidget({ data, width, height }: { data: GardenWidgetData | null; width: number; height: number }) {
  const w = width > 0 ? width : 250;
  const h = height > 0 ? height : 150;
  if (!data) {
    return (
      <FlexWidget
        style={{ width: 'match_parent', height: 'match_parent', backgroundColor: FOG, borderRadius: 22, justifyContent: 'center', alignItems: 'center', padding: 16 }}
        clickAction="OPEN_URI"
        clickActionData={{ uri: 'dodone://garden' }}
      >
        <TextWidget text="Open DoDone to grow your garden" style={{ fontSize: 14, color: '#3d5a32', textAlign: 'center' }} />
      </FlexWidget>
    );
  }
  // The picture fills the cell and the words sit over its bottom-left corner.
  // OverlapWidget is the library's way to stack one view on another.
  return (
    <OverlapWidget
      style={{ width: 'match_parent', height: 'match_parent', backgroundColor: FOG, borderRadius: 22 }}
      clickAction="OPEN_URI"
      clickActionData={{ uri: 'dodone://garden' }}
    >
      <ImageWidget
        // The native loader reads file:// paths, which the type leaves out.
        image={data.image as ImageWidgetSource}
        imageWidth={cover(data, w, h).width}
        imageHeight={cover(data, w, h).height}
        radius={22}
      />
      <FlexWidget style={{ width: 'match_parent', height: 'match_parent', justifyContent: 'flex-end', padding: 10, flexGap: 4 }}>
        <TextWidget
          text={data.title}
          style={{ fontSize: 12, fontWeight: '600', color: '#1f2a1a', backgroundColor: '#ffffffd1', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 }}
        />
        {data.wilting && data.note ? (
          <TextWidget
            text={data.note}
            maxLines={2}
            style={{ fontSize: 11, color: '#7a4a0e', backgroundColor: '#fff8ebe6', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 }}
          />
        ) : null}
      </FlexWidget>
    </OverlapWidget>
  );
}

/**
 * The picture is drawn at the widget's size, so normally this is that size.
 * After a resize, scale it to cover the new cell instead of stretching it.
 */
export function cover(data: Pick<GardenWidgetData, 'width' | 'height'>, w: number, h: number): { width: number; height: number } {
  if (data.width <= 0 || data.height <= 0) return { width: w, height: h };
  const scale = Math.max(w / data.width, h / data.height);
  return { width: Math.round(data.width * scale), height: Math.round(data.height * scale) };
}
