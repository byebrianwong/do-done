/**
 * What a screen reader says for a task row.
 *
 * The row draws urgency as a coloured mark and nothing else, so the words for
 * it have to come from here. Pure, because `apps/mobile` has no renderer to
 * test the row itself with.
 */
import { PRIORITY_CONFIG, type RowGutter } from '@do-done/shared';

export interface RowLabelParts {
  title: string;
  completed: boolean;
  gutter: RowGutter;
  /** The muted line under the title: "3 days ago · Home". */
  subline: string;
  /** "1h 30m", or empty. */
  estimate: string;
}

export function rowLabel(row: RowLabelParts): string {
  return [
    row.title,
    row.completed ? 'completed' : gutterWords(row.gutter),
    row.subline.replaceAll(' · ', ', '),
    row.estimate && `estimate ${row.estimate}`,
  ]
    .filter(Boolean)
    .join(', ');
}

function gutterWords(gutter: RowGutter): string {
  if (!gutter) return '';
  if (gutter === 'overdue') return 'overdue';
  return `${PRIORITY_CONFIG[gutter].label} priority`;
}

/** What the leading control is called. It is a checkbox in both modes. */
export function ringLabel(title: string, selecting: boolean): string {
  return selecting ? `Select ${title}` : `Complete ${title}`;
}

/**
 * The row's actions for a screen reader. A swipe is not available to one, and
 * VoiceOver reads the row as a single element, so it cannot reach the ring.
 */
export function rowActions(completed: boolean): Array<{ name: string; label: string }> {
  return [
    { name: 'toggle', label: completed ? 'Reopen' : 'Complete' },
    ...(completed
      ? []
      : [
          { name: 'today', label: 'Schedule for today' },
          { name: 'tomorrow', label: 'Schedule for tomorrow' },
        ]),
    { name: 'delete', label: 'Delete' },
  ];
}
