import { useMemo } from 'react';
import type { Project } from '@do-done/shared';

import { useProjects } from './task-queries';

/** What a task view needs to know about a project: its name, colour and kind. */
export interface DisplayProject {
  id: string;
  name: string;
  color: string;
  /** `list` for a shopping list or checklist, which is never offered as a filter. */
  kind?: Project['kind'];
}

/**
 * The projects for a view's grouping and its Display sheet.
 *
 * From `useProjects`, not `useProjectsWithCounts`: the counts change on every
 * tick, which would hand `applyDisplay` a new project list each time.
 */
export function useDisplayProjects(): DisplayProject[] {
  const { data } = useProjects();
  return useMemo(
    () =>
      (data ?? []).map(({ id, name, color, kind }) => ({ id, name, color, kind })),
    [data]
  );
}
