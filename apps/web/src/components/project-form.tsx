"use client";

import { useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  PROJECT_COLOR_OPTIONS,
  DEFAULT_PROJECT_COLORS,
  projectColorName,
} from "@do-done/shared";
import type { Project, ProjectKind } from "@do-done/shared";
import { isShoppingList, projectKind } from "@do-done/shared";
import { getClientProjectsApi } from "@/lib/supabase/projects-client";
import { demoHref, isDemoPath } from "@/lib/demo/mode";
import { ProjectIconPicker } from "@/components/project-icon-picker";
import { useBackdropDismiss } from "@/lib/backdrop-dismiss";
import { useRowMotion } from "@/lib/row-motion-context";

interface ProjectFormProps {
  project?: Project; // present = edit mode, absent = create mode
  onClose: () => void;
  /**
   * What is being created. A shopping list is the same row with a different
   * `kind`, so this is the same form with different words on it — the colour,
   * the icon picker and the delete confirmation are all identical, and forking
   * the component would mean maintaining two of each.
   *
   * Ignored in edit mode: the row already knows what it is, and converting
   * between the two is a deliberate action from the list's own menu rather
   * than a dropdown someone can brush past while renaming.
   */
  kind?: ProjectKind;
}

export function ProjectForm({ project, onClose, kind }: ProjectFormProps) {
  const effectiveKind: ProjectKind = project ? projectKind(project) : kind ?? "tasks";
  const isList = effectiveKind === "list";
  const noun = isList ? "list" : "project";
  const router = useRouter();
  const [, startTransition] = useTransition();
  const { refresh } = useRowMotion();
  // Where a delete lands. Derived from the path for the same reason
  // `SidebarNav` and `taskPath()` do it: a bare "/lists" would send a demo
  // visitor to the login wall the demo exists to avoid.
  const pathname = usePathname();
  const demo = isDemoPath(pathname ?? "");
  const [name, setName] = useState(project?.name ?? "");
  const [color, setColor] = useState(
    project?.color ?? DEFAULT_PROJECT_COLORS[0]
  );
  const [icon, setIcon] = useState(project?.icon ?? "");
  // A new list starts as a shopping list, which is what nearly every list is.
  const [shopping, setShopping] = useState(
    project ? isShoppingList(project) : true
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedColorName = projectColorName(color);

  async function handleSave() {
    if (!name.trim()) return;
    setSaving(true);
    setError(null);

    const projects = await getClientProjectsApi();

    /*
      `is_shopping` is sent only when it says something the column default does
      not: false on create, and a change on edit. A rename from this bundle
      against a database that has not had the migration yet would otherwise
      name a column the table lacks, and fail.
    */
    const shoppingChanged =
      isList && !!project && isShoppingList(project) !== shopping;
    const result = project
      ? await projects.update(project.id, {
          name: name.trim(),
          color,
          icon: icon || undefined,
          ...(shoppingChanged ? { is_shopping: shopping } : {}),
        })
      : await projects.create({
          name: name.trim(),
          color,
          icon: icon || undefined,
          kind: effectiveKind,
          ...(isList && !shopping ? { is_shopping: false } : {}),
        });

    setSaving(false);
    if (result.error) {
      setError(result.error.message);
      return;
    }
    onClose();
    refresh();
  }

  async function handleDelete() {
    if (!project) return;
    if (
      !confirm(
        isList
          ? `Delete list "${project.name}"? Everything on it will be unfiled.`
          : `Delete project "${project.name}"? Tasks in it will be unassigned.`
      )
    )
      return;
    const projects = await getClientProjectsApi();
    const { error } = await projects.delete(project.id);
    if (error) {
      setError(error.message);
      return;
    }
    onClose();
    startTransition(() =>
      router.push(demoHref(isList ? "/lists" : "/projects", demo))
    );
  }

  const backdrop = useBackdropDismiss<HTMLDivElement>(onClose);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
      {...backdrop}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-xl bg-white shadow-2xl dark:bg-neutral-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-3 dark:border-neutral-800">
          <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
            {project ? `Edit ${noun}` : `New ${noun}`}
          </h2>
          <button
            onClick={onClose}
            className="rounded p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-600 dark:hover:bg-neutral-800"
          >
            <svg
              className="h-4 w-4"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        </div>

        {/* Capped because the icon grid expands in flow below; a tall dialog
            scrolls its body rather than running off the screen. */}
        <div className="max-h-[70vh] space-y-4 dd-scroll overflow-y-auto p-5">
          <div>
            <label className="mb-1 block text-xs font-medium text-neutral-500">
              Name
            </label>
            <input
              type="text"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSave()}
              placeholder={
                isList ? "Groceries, Amazon, …" : "Engineering, Personal, …"
              }
              className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-baseline justify-between">
              <label className="block text-xs font-medium text-neutral-500">
                Color
              </label>
              {/* With 28 swatches the selected border alone is a small target
                  for the eye — naming the choice confirms it. */}
              <span className="text-[11px] text-neutral-400">
                {selectedColorName}
              </span>
            </div>
            {/* Fixed at twelve columns so the bright row and its darker
                counterpart stay vertically paired at every width; the swatches
                scale instead of reflowing. */}
            <div className="grid grid-cols-12 gap-1.5">
              {PROJECT_COLOR_OPTIONS.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => setColor(c.value)}
                  title={c.name}
                  className={`aspect-square w-full rounded-full border-2 transition-transform hover:scale-110 ${
                    color === c.value
                      ? "border-neutral-900 dark:border-white"
                      : "border-transparent"
                  }`}
                  style={{ backgroundColor: c.value }}
                  aria-label={c.name}
                  aria-pressed={color === c.value}
                />
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-neutral-500">
              Icon{" "}
              <span className="font-normal text-neutral-400">(optional)</span>
            </label>
            <ProjectIconPicker value={icon} onChange={setIcon} color={color} />
          </div>

          {isList && (
            /*
              Lists only. On, the list groups by aisle, takes `@store`, keeps a
              pantry and joins All shopping. Off, it is a plain checklist.
              Switching changes no item, so it can be flipped back without
              losing anything.
            */
            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={shopping}
                onChange={(e) => setShopping(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-neutral-300 text-indigo-500 focus:ring-indigo-500/30 dark:border-neutral-700"
              />
              <span>
                <span className="block text-sm font-medium text-neutral-800 dark:text-neutral-200">
                  Shopping list
                </span>
                <span className="block text-xs text-neutral-500">
                  {shopping
                    ? "Grouped by aisle, with shops and what you bought before. Shown in All shopping."
                    : "A plain checklist. No aisles, shops or pantry."}
                </span>
              </span>
            </label>
          )}

          {error && (
            <div className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-600 dark:bg-red-950 dark:text-red-400">
              {error}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-neutral-200 bg-neutral-50 px-5 py-3 dark:border-neutral-800 dark:bg-neutral-950">
          {project ? (
            <button
              onClick={handleDelete}
              className="text-xs font-medium text-red-500 hover:text-red-600"
            >
              Delete
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button
              onClick={onClose}
              className="rounded-md border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              disabled={saving || !name.trim()}
              className="rounded-md bg-indigo-500 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-600 disabled:opacity-50"
            >
              {saving ? "Saving..." : project ? "Save" : "Create"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
