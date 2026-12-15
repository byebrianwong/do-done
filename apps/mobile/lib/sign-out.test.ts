import { describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';

vi.mock('./supabase', () => ({ supabase: {}, authStorage: {}, AUTH_STORAGE_KEY: 'k' }));

import { signOutOfPhone } from './sign-out';
import type { AccountStatus } from './account';

/** Records the order of the steps, and answers each signOut in turn. */
function setup(status: AccountStatus, answers: unknown[]) {
  const steps: string[] = [];
  return {
    steps,
    run: () =>
      signOutOfPhone({
        account: {
          current: () => ({ status, session: {} as Session }),
          forget: () => void steps.push('forget'),
        },
        signOut: async () => {
          steps.push('signOut');
          return { error: answers.shift() ?? null };
        },
        removeStoredSession: async () => void steps.push('remove'),
      }),
  };
}

describe('signOutOfPhone', () => {
  it('is one auth-js call when the server answers', async () => {
    const { run, steps } = setup('live', []);
    await run();
    expect(steps).toEqual(['signOut']);
  });

  it('signs out anyway when the server cannot be told', async () => {
    const { run, steps } = setup('live', [new Error('Network request failed')]);
    await run();
    expect(steps).toEqual(['signOut', 'remove', 'forget', 'signOut']);
  });

  it('does not wait for a refresh that cannot finish', async () => {
    const { run, steps } = setup('offline', []);
    await run();
    expect(steps).toEqual(['remove', 'forget', 'signOut']);
  });
});
