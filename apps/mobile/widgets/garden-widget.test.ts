/**
 * The Garden widget, tested where a device can't help.
 *
 * Every failure here is silent on a home screen: a name the handler doesn't
 * route draws nothing, a tree the library can't build draws nothing, and a
 * picture saved under a reused name can be shown from a launcher's cache.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { buildGarden, gardenCaption, gardenSeed } from '@do-done/shared';

vi.mock('react-native', () => ({
  Image: { resolveAssetSource: () => null },
  Platform: { OS: 'android' },
}));

vi.mock('react-native-android-widget', async () => {
  const [flex, text, image, overlap] = await Promise.all([
    import('react-native-android-widget/src/widgets/FlexWidget'),
    import('react-native-android-widget/src/widgets/TextWidget'),
    import('react-native-android-widget/src/widgets/ImageWidget'),
    import('react-native-android-widget/src/widgets/OverlapWidget'),
  ]);
  return {
    FlexWidget: flex.FlexWidget,
    TextWidget: text.TextWidget,
    ImageWidget: image.ImageWidget,
    OverlapWidget: overlap.OverlapWidget,
  };
});

vi.mock('@/lib/runtime', () => ({ IS_EXPO_GO: false }));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: vi.fn(async () => null), setItem: vi.fn(), removeItem: vi.fn() },
}));

const { buildWidgetTree } = await import('react-native-android-widget/src/api/build-widget-tree');
const { GardenWidget, GARDEN_WIDGET, cover } = await import('./GardenWidget');
const { needsSnapshot, snapshotFileName, snapshotKey } = await import('@/lib/garden-widget');

type Node = { type: string; props: Record<string, unknown>; children?: Node[] };

function texts(node: Node): string[] {
  const own = node.type === 'TextWidget' ? [String(node.props.text)] : [];
  return [...own, ...(node.children ?? []).flatMap(texts)];
}
function find(node: Node, type: string): Node[] {
  const own = node.type === type ? [node] : [];
  return [...own, ...(node.children ?? []).flatMap((c) => find(c, type))];
}

const DATA = {
  image: 'file:///data/user/0/com.beamer408.dodone/files/garden-widget-abc.png',
  width: 250,
  height: 150,
  title: '57 days worked',
  note: "It's drooping. Finishing a task brings it halfway back.",
  wilting: true,
};

describe('GardenWidget', () => {
  it('draws the saved picture with its words over it, and opens the garden', () => {
    const tree = buildWidgetTree(React.createElement(GardenWidget, { data: DATA, width: 250, height: 150 })) as Node;
    // OverlapWidget reaches the native side as a FrameLayout.
    expect(tree.type).toBe('FrameLayoutWidget');
    expect(tree.props.clickAction).toBe('OPEN_URI');
    const images = find(tree, 'ImageWidget');
    expect(images).toHaveLength(1);
    expect(texts(tree)).toEqual(['57 days worked', DATA.note]);
  });

  it('leaves out the note when the garden is healthy', () => {
    const tree = buildWidgetTree(
      React.createElement(GardenWidget, { data: { ...DATA, wilting: false, note: 'The cherry tree is a sapling.' }, width: 250, height: 150 })
    ) as Node;
    expect(texts(tree)).toEqual(['57 days worked']);
  });

  it('says what to do when the app has not drawn a picture yet', () => {
    const tree = buildWidgetTree(React.createElement(GardenWidget, { data: null, width: 250, height: 150 })) as Node;
    expect(find(tree, 'ImageWidget')).toHaveLength(0);
    expect(texts(tree)).toEqual(['Open DoDone to grow your garden']);
    expect(tree.props.clickAction).toBe('OPEN_URI');
  });

  it('covers a resized cell instead of stretching the picture', () => {
    expect(cover({ width: 250, height: 150 }, 250, 150)).toEqual({ width: 250, height: 150 });
    const wider = cover({ width: 250, height: 150 }, 400, 150);
    expect(wider.width).toBe(400);
    expect(wider.height).toBe(240);
    expect(cover({ width: 0, height: 0 }, 300, 200)).toEqual({ width: 300, height: 200 });
  });
});

describe('when the widget needs a new picture', () => {
  const seed = gardenSeed('user-1');
  const days = (n: number) => Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 11, 6 - (n - 1 - i))).toISOString().slice(0, 10));
  const size = { width: 250, height: 150 };

  it('keeps the same key for the same garden and size, so nothing is redrawn', () => {
    const g = buildGarden({ days: days(30), today: '2026-12-06', seed });
    const k1 = snapshotKey(g, gardenCaption(g, '2026-12-06'), size);
    const k2 = snapshotKey(buildGarden({ days: days(30), today: '2026-12-06', seed }), gardenCaption(g, '2026-12-06'), size);
    expect(k1).toBe(k2);
    expect(needsSnapshot(k1)).toBe(true);
  });

  it('changes the key when a day is worked, the garden wilts, or the widget is resized', () => {
    const g = buildGarden({ days: days(30), today: '2026-12-06', seed });
    const base = snapshotKey(g, gardenCaption(g, '2026-12-06'), size);
    const grown = buildGarden({ days: [...days(30), '2026-12-07'], today: '2026-12-07', seed });
    expect(snapshotKey(grown, gardenCaption(grown, '2026-12-07'), size)).not.toBe(base);
    const wilted = buildGarden({ days: days(30), today: '2026-12-20', seed });
    expect(snapshotKey(wilted, gardenCaption(wilted, '2026-12-20'), size)).not.toBe(base);
    expect(snapshotKey(g, gardenCaption(g, '2026-12-06'), { width: 320, height: 150 })).not.toBe(base);
  });

  it('saves each picture under a name of its own', () => {
    expect(snapshotFileName('a')).not.toBe(snapshotFileName('b'));
    expect(snapshotFileName('a')).toBe(snapshotFileName('a'));
    expect(snapshotFileName('a')).toMatch(/^garden-widget-[0-9a-z]+\.png$/);
  });
});

describe('the Garden widget is wired up', () => {
  it('uses the name the handler routes on and the config declares', () => {
    const handler = readFileSync(resolve(__dirname, 'widget-task-handler.ts'), 'utf8');
    expect(handler).toContain(`const GARDEN_WIDGET = '${GARDEN_WIDGET}';`);
    const config = readFileSync(resolve(__dirname, '..', 'app.config.ts'), 'utf8');
    expect(config).toContain(`name: "${GARDEN_WIDGET}"`);
  });

  it('opens a route that exists', () => {
    const route = readFileSync(resolve(__dirname, '..', 'app', 'garden.tsx'), 'utf8');
    expect(route).toContain('export default function GardenScreen');
  });
});
