import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));

const { drawDelay, parsePicture, pictureFor, pictureKey } = await import('./garden-picture');

const garden = { seed: 7, daysWorked: 90, plants: [], cherryStage: 4, wilt: 0 };
const size = { width: 358, height: 160 };

describe('pictureKey', () => {
  it('is the same for the same garden, so a re-read of the days draws nothing', () => {
    expect(pictureKey({ ...garden }, { ...size }, 'a')).toBe(pictureKey(garden, size, 'a'));
  });

  it('ignores a sub-pixel difference in the measured width', () => {
    expect(pictureKey(garden, { ...size, width: 358.2 }, 'a')).toBe(pictureKey(garden, size, 'a'));
  });

  it.each([
    ['a day worked', pictureKey({ ...garden, daysWorked: 91 }, size, 'a')],
    ['a wilt', pictureKey({ ...garden, wilt: 0.5 }, size, 'a')],
    ['another account', pictureKey({ ...garden, seed: 8 }, size, 'a')],
    ['a rotation', pictureKey(garden, { width: 700, height: 160 }, 'a')],
    ['a bundle that may draw it differently', pictureKey(garden, size, 'b')],
  ])('changes with %s', (_what, key) => {
    expect(key).not.toBe(pictureKey(garden, size, 'a'));
  });
});

describe('pictureFor', () => {
  const picture = { key: 'old', seed: 7, file: 'garden-strip-abc.png' };

  it('shows an out-of-date picture of the same garden until the new one is drawn', () => {
    expect(pictureFor(picture, 7)).toBe(picture);
  });

  it("never shows another account's garden", () => {
    expect(pictureFor(picture, 8)).toBeNull();
    expect(pictureFor(picture, null)).toBeNull();
  });
});

describe('parsePicture', () => {
  it('reads back what was stored', () => {
    const picture = { key: 'k', seed: 7, file: 'garden-strip-m1x2.png' };
    expect(parsePicture(JSON.stringify(picture))).toEqual(picture);
  });

  it.each([null, '', 'nonsense', 'null', '{}', '{"key":"k","seed":7,"file":"../secrets.png"}'])(
    'treats %s as no picture',
    (raw) => {
      expect(parsePicture(raw)).toBeNull();
    }
  );
});

it('waits longer to replace a picture than to draw the first one', () => {
  expect(drawDelay(true)).toBeGreaterThan(drawDelay(false));
});
