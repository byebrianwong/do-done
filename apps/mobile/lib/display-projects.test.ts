import { expect, it, vi } from 'vitest';
import type { Project } from '@do-done/shared';

vi.mock('./task-queries', () => ({ useProjects: vi.fn() }));
const { filterableProjects, toDisplayProjects } = await import('./display-projects');

const projects = toDisplayProjects([
  { id: 'work', name: 'Work', color: '#000000' },
  { id: 'food', name: 'Groceries', color: '#000000', kind: 'list' },
] as Project[]);

it('does not offer a shopping list as a filter: no task view shows its items', () => {
  expect(filterableProjects(projects, []).map((p) => p.id)).toEqual(['work']);
});

it('keeps a list that is already selected, so the filter can be switched off', () => {
  expect(filterableProjects(projects, ['food']).map((p) => p.id)).toEqual(['work', 'food']);
});
