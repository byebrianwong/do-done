import { RECURRENCE_PRESETS } from "@do-done/shared";
import { formatRrule } from "@do-done/task-engine";

/**
 * The rows of the task editor's Repeat picker.
 *
 * The presets come from `RECURRENCE_PRESETS`, the list mobile's Repeat row and
 * the row subline also read, so a rule picked here prints the same label
 * everywhere. Two web additions:
 *
 * - The preset with no rule is labelled "Does not repeat" rather than "None".
 *   In a list of frequencies, "None" reads as a missing value rather than a
 *   choice.
 * - A rule that is not a preset (quick-add writes "every monday and friday" as
 *   `FREQ=WEEKLY;BYDAY=MO,FR`) gets its own selected row, named by
 *   `formatRrule`. Without it the picker would show nothing selected, and
 *   picking a preset would be the only way to find out what the task did.
 */
export interface RepeatChoice {
  key: string;
  rule: string | null;
  label: string;
  selected: boolean;
}

export const NO_REPEAT_LABEL = "Does not repeat";

export function repeatChoices(value: string | null): RepeatChoice[] {
  const current = value || null;
  const choices: RepeatChoice[] = RECURRENCE_PRESETS.map((p) => ({
    key: p.rule ?? "none",
    rule: p.rule,
    label: p.rule === null ? NO_REPEAT_LABEL : p.label,
    selected: p.rule === current,
  }));
  if (current && !RECURRENCE_PRESETS.some((p) => p.rule === current)) {
    choices.push({
      key: current,
      rule: current,
      label: formatRrule(current),
      selected: true,
    });
  }
  return choices;
}

/** What the Repeat button says: the rule's name, or "Repeat" when unset. */
export function repeatButtonLabel(value: string | null): string {
  if (!value) return "Repeat";
  const preset = RECURRENCE_PRESETS.find((p) => p.rule === value);
  return preset ? preset.label : formatRrule(value);
}
