/**
 * Every control a screen reader can reach has a name.
 *
 * A button that shows only an icon has no text to read, so it needs an
 * `accessibilityLabel`. Seventeen did not have one, the ring that completes a
 * task among them. There is no renderer here, so this reads the source: it finds
 * each pressable in the JSX and looks for a label or some text inside it.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const PRESSABLES = new Set([
  'Pressable',
  'TouchableOpacity',
  'BaseButton',
  'RectButton',
  'AnimatedPressable',
]);

function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.tsx') && !f.includes('.test.'))
    .map((f) => join(dir, f));
}

/** Whether this element, or anything in it, puts words on screen. */
function showsText(node: ts.Node): boolean {
  if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
    // `Text`, and the app's own components that draw some.
    const name = node.tagName.getText();
    if (/Text|Label|Title|Row$|Chip$|Card$|Preview$/.test(name)) return true;
  }
  // What the caller put inside. The caller is checked where it does.
  if (ts.isJsxExpression(node) && node.expression?.getText() === 'children') return true;
  return ts.forEachChild(node, (child) => showsText(child) || undefined) ?? false;
}

function unlabelled(file: string): string[] {
  const text = readFileSync(join(ROOT, file), 'utf8');
  if (![...PRESSABLES].some((name) => text.includes(`<${name}`))) return [];
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    const opening = ts.isJsxElement(node)
      ? node.openingElement
      : ts.isJsxSelfClosingElement(node)
        ? node
        : null;
    if (opening && PRESSABLES.has(opening.tagName.getText())) {
      const props = opening.attributes.properties;
      const has = (name: string) =>
        props.some((p) => ts.isJsxAttribute(p) && p.name.getText() === name);
      const named =
        has('accessibilityLabel') ||
        // Hidden from a screen reader on purpose.
        props.some((p) => p.getText() === 'accessible={false}') ||
        // The caller's props are spread in, and carry the label.
        props.some((p) => ts.isJsxSpreadAttribute(p));
      if (!named && !(ts.isJsxElement(node) && node.children.some((c) => showsText(c)))) {
        const { line } = tree.getLineAndCharacterOfPosition(node.getStart());
        found.push(`${file}:${line + 1}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

describe('controls have names', () => {
  it('labels every button that shows no text', () => {
    expect([...sources('app'), ...sources('components')].flatMap(unlabelled)).toEqual([]);
    // It parses about 90 files, which can pass five seconds on a busy machine.
  }, 30_000);
});
