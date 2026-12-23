import { describe, expect, it } from 'vitest';

import { sharedProjectId } from './shared-project';

const inProject = (project_id: string | null) => ({ project_id });

describe('sharedProjectId', () => {
  it('names the project of one task', () => {
    expect(sharedProjectId([inProject('home')])).toBe('home');
  });

  it('answers "No project" only when no task has one', () => {
    expect(sharedProjectId([inProject(null), inProject(null)])).toBeNull();
    expect(sharedProjectId([inProject(null), inProject('home')])).toBeUndefined();
  });

  it('names a project only when every task is in it', () => {
    expect(sharedProjectId([inProject('home'), inProject('home')])).toBe('home');
    expect(sharedProjectId([inProject('home'), inProject('work')])).toBeUndefined();
  });

  it('gives no answer for nothing, or for a task it cannot see', () => {
    expect(sharedProjectId([])).toBeUndefined();
    expect(sharedProjectId([null])).toBeUndefined();
    expect(sharedProjectId([inProject(null), null])).toBeUndefined();
  });
});
