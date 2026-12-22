import { useMemo } from 'react';
import { projectKind, type Project } from '@do-done/shared';

import { useProjects } from './task-queries';

/** What a task view needs to know about a project: its name, colour and kind. */
export interface DisplayProject {
  id: string;
  name: string;
  color: string;
  /** A shopping list or checklist. Its items never appear in a task view. */
  isList: boolean;
}

/**
 * The projects for a view's grouping and its Display sheet.
 *
 * From `useProjects`, not `useProjectsWithCounts`: the counts change on every
 * tick, which would hand `applyDisplay` a new project list each time.
 */
export function useDisplayProjects(): DisplayProject[] {
  const { data } = useProjects();
  return useMemo(() => toDisplayProjects(data ?? []), [data]);
}

export function toDisplayProjects(projects: Project[]): DisplayProject[] {
  return projects.map((p) => ({
    id: p.id,
    name: p.name,
    color: p.color,
    isList: projectKind(p) === 'list',
  }));
}

/**
 * The projects to offer as filters.
 *
 * Lists are left out: filtering a task view to one always gave an empty list.
 * One that is already selected stays, so a filter saved before this can still be
 * switched off.
 */
export function filterableProjects(
  projects: DisplayProject[],
  selected: readonly string[]
): DisplayProject[] {
  return projects.filter((p) => !p.isList || selected.includes(p.id));
}
