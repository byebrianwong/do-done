/**
 * Keeps idle list rows out of Reanimated's list of animated views.
 *
 * Reanimated re-applies every view that has ever returned an animated style, on
 * every scroll event on Android and on every React commit. Five such views in
 * each idle row took most of the main thread during a scroll. Nothing on screen
 * looks wrong when one comes back, so this reads the source instead. See "An
 * idle animated view costs work on every frame" in CLAUDE.md.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..');

/** Everything a row or a section header in a list is built from. */
const ROW_FILES = [
  'components/TaskItem.tsx',
  'components/ListItemRow.tsx',
  'components/OverdueSection.tsx',
  'components/SwipeRow.tsx',
  'components/RowLift.tsx',
  'components/FoldAway.tsx',
  'components/SectionHeader.tsx',
  'components/StruckText.tsx',
  'components/CompletionMarks.tsx',
  'components/CompletionSpark.tsx',
  'components/timeline/TimelineTaskBlock.tsx',
  'lib/use-row-exit.ts',
  'lib/use-happy-pop.ts',
];

/**
 * Components mounted only once their animation is needed, so an idle row has
 * none. Add one here only if that is true of it.
 */
const ON_DEMAND = [
  'RowExitMotion',
  'LiftMotion',
  'StrikeRule',
  'MovingCheck',
  'CompletionHalo',
  'CompletionSpark',
  'Particle',
];

/** Each animated style in the source, with the function it belongs to. */
function animatedStyles(source: string) {
  const found: { owner: string; body: string }[] = [];
  for (const { index } of source.matchAll(/useAnimatedStyle\(/g)) {
    const before = source.slice(0, index);
    const owner = [...before.matchAll(/^(?:export )?(?:default )?function (\w+)/gm)].at(-1)?.[1];
    // To the closing bracket of the call.
    let depth = 0;
    let end = index + 'useAnimatedStyle'.length;
    do {
      if (source[end] === '(') depth++;
      if (source[end] === ')') depth--;
      end++;
    } while (depth > 0);
    found.push({ owner: owner ?? '?', body: source.slice(index, end) });
  }
  return found;
}

describe('an idle row returns no animated style', () => {
  it.each(ROW_FILES)('%s', (file) => {
    const always = animatedStyles(readFileSync(join(root, file), 'utf8'))
      .filter(({ owner }) => !ON_DEMAND.includes(owner))
      .filter(({ body }) => !/return \{\};/.test(body))
      .map(({ owner }) => owner);
    expect(always).toEqual([]);
  });

  it('finds the styles it is meant to check', () => {
    const all = ROW_FILES.flatMap((f) => animatedStyles(readFileSync(join(root, f), 'utf8')));
    expect(all.length).toBeGreaterThan(8);
    expect(all.map((s) => s.owner)).toContain('SwipeRow');
  });

  it('includes the drag library, through our patch', () => {
    const require = createRequire(__filename);
    const library = dirname(require.resolve('react-native-draggable-flatlist/package.json'));
    const cell = readFileSync(join(library, 'src/components/CellRendererComponent.tsx'), 'utf8');
    const styles = animatedStyles(cell);
    expect(styles.map((s) => s.owner)).toEqual(['CellMotion']);
    expect(styles[0].body).toMatch(/return \{\};/);
  });
});
