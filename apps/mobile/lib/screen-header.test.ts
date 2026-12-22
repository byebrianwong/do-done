/**
 * Buttons in a title bar do not steal each other's taps.
 *
 * They were 30dp boxes, 4dp apart, with 8dp of `hitSlop`. React Native gives
 * the overlap to the later sibling, so the right edge of one button pressed the
 * next. A header button is now as big as its target and has no `hitSlop`.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');

describe('title bars', () => {
  it('gives header buttons a full-size box and no hitSlop', () => {
    const source = read('components/ScreenHeader.tsx');
    expect(source).toContain("Platform.OS === 'ios' ? 44 : 48");
    expect(source).not.toMatch(/hitSlop=/);
  });

  it('builds every native headerRight from the shared buttons', () => {
    const files = readdirSync(join(ROOT, 'app'), { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.tsx'))
      .map((f) => join('app', f))
      .concat('components/ListDetail.tsx');
    const own = files.filter((file) => {
      const source = read(file);
      return /headerRight:/.test(source) && !/<HeaderActions>/.test(source);
    });
    expect(own).toEqual([]);
  });

  // Upcoming and Inbox had no way to Settings, because each screen listed its
  // own rows. `ListActionsMenu` adds them now.
  it('leaves Completed and Settings to the menu itself', () => {
    const screens = [
      'app/search.tsx',
      'app/completed.tsx',
      'app/tags/[tag].tsx',
      'app/(tabs)/lists/index.tsx',
      'app/(tabs)/projects/index.tsx',
      'app/(tabs)/projects/[id].tsx',
      ...['Today', 'Upcoming', 'All', 'Inbox', 'Timeline'].map(
        (name) => `components/views/${name}View.tsx`
      ),
    ];
    for (const file of screens) {
      expect(read(file), file).toMatch(/<ListActionsMenu/);
      expect(read(file), file).not.toMatch(/key: '(completed|settings)'/);
    }
  });
});
