import { describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { createAccountStore } from './account-store';
import {
  failFastGetSession,
  guardedFetch,
  isAnonymousDataRequest,
  isTokenRefresh,
} from './signed-in-fetch';

const KEY = 'public-key';
const BASE = 'https://proj.supabase.co';
const REFRESH = `${BASE}/auth/v1/token?grant_type=refresh_token`;

describe('isAnonymousDataRequest', () => {
  it('is a data request carrying the public key as its token', () => {
    expect(isAnonymousDataRequest(`${BASE}/rest/v1/tasks`, `Bearer ${KEY}`, KEY)).toBe(true);
    expect(isAnonymousDataRequest(`${BASE}/storage/v1/object/x`, `Bearer ${KEY}`, KEY)).toBe(true);
  });

  it('is not a request with a real token, nor a sign-in', () => {
    expect(isAnonymousDataRequest(`${BASE}/rest/v1/tasks`, 'Bearer jwt', KEY)).toBe(false);
    expect(isAnonymousDataRequest(REFRESH, `Bearer ${KEY}`, KEY)).toBe(false);
  });
});

describe('isTokenRefresh', () => {
  it('is the refresh, not a sign-in', () => {
    expect(isTokenRefresh(REFRESH)).toBe(true);
    expect(isTokenRefresh(`${BASE}/auth/v1/token?grant_type=password`)).toBe(false);
  });
});

describe('guardedFetch', () => {
  // A client with no session sends the public key, which is the case guarded.
  function query(isSignedIn: boolean) {
    const base = vi.fn(async () => new Response('[]', { status: 200 }));
    const client = createClient(BASE, KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: guardedFetch(base as unknown as typeof fetch, {
          publicKey: KEY,
          isSignedIn: () => isSignedIn,
          onRefreshUnreachable: () => {},
        }),
      },
    });
    return { base, result: client.from('tasks').select('*') };
  }

  it('answers an anonymous read with an expired token, not an empty list', async () => {
    const { base, result } = query(true);
    const { data, error } = await result;
    expect(data).toBeNull();
    expect(error?.code).toBe('PGRST301');
    expect(base).not.toHaveBeenCalled();
  });

  it('lets it through when nobody is signed in', async () => {
    const { base, result } = query(false);
    expect((await result).data).toEqual([]);
    expect(base).toHaveBeenCalled();
  });

  it('reports a refresh that got no answer, and only that', async () => {
    const onRefreshUnreachable = vi.fn();
    const failing = guardedFetch(
      async () => {
        throw new TypeError('Network request failed');
      },
      { publicKey: KEY, isSignedIn: () => true, onRefreshUnreachable }
    );
    const signedIn = { headers: { Authorization: 'Bearer jwt' } };
    await expect(failing(`${BASE}/rest/v1/tasks`, signedIn)).rejects.toThrow();
    expect(onRefreshUnreachable).not.toHaveBeenCalled();
    await expect(failing(REFRESH)).rejects.toThrow('Network request failed');
    expect(onRefreshUnreachable).toHaveBeenCalledTimes(1);

    // A refusal is an answer. auth-js signs the person out over it.
    const refused = guardedFetch(async () => new Response('{}', { status: 400 }), {
      publicKey: KEY,
      isSignedIn: () => true,
      onRefreshUnreachable,
    });
    await refused(REFRESH);
    expect(onRefreshUnreachable).toHaveBeenCalledTimes(1);

    // A gateway error is not. auth-js keeps the session and retries.
    const gateway = guardedFetch(async () => new Response('', { status: 503 }), {
      publicKey: KEY,
      isSignedIn: () => true,
      onRefreshUnreachable,
    });
    expect((await gateway(REFRESH)).status).toBe(503);
    expect(onRefreshUnreachable).toHaveBeenCalledTimes(2);
    await gateway(`${BASE}/rest/v1/tasks`, signedIn);
    expect(onRefreshUnreachable).toHaveBeenCalledTimes(2);
  });
});

describe('failFastGetSession', () => {
  /** A store whose token is expired, and which a failed refresh turns offline. */
  async function expiredAccount() {
    const store = createAccountStore();
    store.connect({
      readStored: async () =>
        JSON.stringify({
          access_token: 'a',
          refresh_token: 'r',
          expires_at: 1,
          user: { id: 'user-a' },
        }),
      onAuthEvent: () => {},
    });
    await store.ready();
    return store;
  }

  it('does not ask auth-js while offline', async () => {
    const store = await expiredAccount();
    const real = vi.fn(async () => ({ data: { session: 'from auth-js' }, error: null }));
    const getSession = failFastGetSession(real, store);
    expect((await getSession()).data.session).toBe('from auth-js');

    store.refreshUnreachable();
    expect((await getSession()).data.session).toBeNull();
    expect(real).toHaveBeenCalledTimes(1);
  });

  it('answers a caller that was already waiting', async () => {
    const store = await expiredAccount();
    const getSession = failFastGetSession(() => new Promise<never>(() => {}), store);
    const waiting = getSession();
    store.refreshUnreachable();
    expect((await waiting).data.session).toBeNull();
  });

  it('passes on what auth-js throws', async () => {
    const store = await expiredAccount();
    const getSession = failFastGetSession(() => Promise.reject(new Error('lock')), store);
    await expect(getSession()).rejects.toThrow('lock');
  });
});
