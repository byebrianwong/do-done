import { describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { isAnonymousDataRequest, refuseAnonymousRequests } from './signed-in-fetch';

const KEY = 'public-key';
const BASE = 'https://proj.supabase.co';

describe('isAnonymousDataRequest', () => {
  it('is a data request carrying the public key as its token', () => {
    expect(isAnonymousDataRequest(`${BASE}/rest/v1/tasks`, `Bearer ${KEY}`, KEY)).toBe(true);
    expect(isAnonymousDataRequest(`${BASE}/storage/v1/object/x`, `Bearer ${KEY}`, KEY)).toBe(true);
  });

  it('is not a request with a real token, nor a sign-in', () => {
    expect(isAnonymousDataRequest(`${BASE}/rest/v1/tasks`, 'Bearer jwt', KEY)).toBe(false);
    expect(isAnonymousDataRequest(`${BASE}/auth/v1/token`, `Bearer ${KEY}`, KEY)).toBe(false);
  });
});

describe('refuseAnonymousRequests', () => {
  // A client with no session sends the public key, which is the case guarded.
  function query(isSignedIn: boolean) {
    const base = vi.fn(async () => new Response('[]', { status: 200 }));
    const client = createClient(BASE, KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: refuseAnonymousRequests(base as unknown as typeof fetch, {
          publicKey: KEY,
          isSignedIn: () => isSignedIn,
        }),
      },
    });
    return { base, result: client.from('tasks').select('*').retry(false) };
  }

  it('turns an empty anonymous answer into an error while signed in', async () => {
    const { base, result } = query(true);
    const { data, error } = await result;
    expect(data).toBeNull();
    // No code, so nothing reads it as the database refusing the request.
    expect(error?.code).toBe('');
    expect(base).not.toHaveBeenCalled();
  });

  it('lets it through when nobody is signed in', async () => {
    const { base, result } = query(false);
    expect((await result).data).toEqual([]);
    expect(base).toHaveBeenCalled();
  });
});
