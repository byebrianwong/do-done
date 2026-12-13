import { describe, expect, it, vi } from 'vitest';
import { createClient, type Session } from '@supabase/supabase-js';
import {
  LOADING_ACCOUNT,
  accountAfterEvent,
  accountAfterUnreachableRefresh,
  accountFromStorage,
  authStorageKey,
  isWaitingForToken,
  parseStoredSession,
  type Account,
} from './account';
import { createAccountStore } from './account-store';
import { failFastGetSession, guardedFetch } from './signed-in-fetch';

const NOW = Date.UTC(2026, 11, 12, 10);

function session(overrides: Partial<Session> = {}): Session {
  return {
    access_token: 'access',
    refresh_token: 'refresh',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: NOW / 1000 + 3600,
    user: { id: 'user-a' },
    ...overrides,
  } as Session;
}

const EXPIRED = session({ expires_at: NOW / 1000 - 3600 });
const SIGNED_OUT: Account = { status: 'signed-out', session: null };

describe('accountFromStorage', () => {
  it('is signed out with nothing stored', () => {
    expect(accountFromStorage(null, NOW)).toEqual(SIGNED_OUT);
  });

  it('is live with a token that has time left', () => {
    expect(accountFromStorage(JSON.stringify(session()), NOW).status).toBe('live');
  });

  it('keeps an expired session’s person signed in while it is refreshed', () => {
    const account = accountFromStorage(JSON.stringify(EXPIRED), NOW);
    expect(account.status).toBe('refreshing');
    expect(account.session?.user.id).toBe('user-a');
  });

  it('counts a token inside auth-js’s refresh margin as expired', () => {
    const soon = session({ expires_at: NOW / 1000 + 60 });
    expect(accountFromStorage(JSON.stringify(soon), NOW).status).toBe('refreshing');
  });

  it.each([
    ['not JSON', '{'],
    ['null', 'null'],
    ['a string', '"x"'],
    ['no refresh token', JSON.stringify({ ...session(), refresh_token: undefined })],
    ['no user', JSON.stringify({ ...session(), user: undefined })],
    ['no user id', JSON.stringify({ ...session(), user: {} })],
  ])('trusts nothing in a stored value that is %s', (_name, raw) => {
    expect(parseStoredSession(raw)).toBeNull();
    expect(accountFromStorage(raw, NOW)).toEqual(SIGNED_OUT);
  });
});

describe('accountAfterEvent', () => {
  const refreshing: Account = { status: 'refreshing', session: EXPIRED };
  const offline: Account = { status: 'offline', session: EXPIRED };
  const live: Account = { status: 'live', session: session() };

  it('stays signed in when the refresh failed on the network', () => {
    // auth-js reports this as INITIAL_SESSION with no session.
    expect(accountAfterEvent(refreshing, 'INITIAL_SESSION', null, NOW)).toEqual(offline);
    expect(accountAfterEvent(offline, 'INITIAL_SESSION', null, NOW)).toBe(offline);
  });

  it('goes live with the new session once the token is refreshed', () => {
    const fresh = session({ access_token: 'new' });
    expect(accountAfterEvent(offline, 'TOKEN_REFRESHED', fresh, NOW)).toEqual({
      status: 'live',
      session: fresh,
    });
  });

  it.each([refreshing, offline, live])('signs out of $status on SIGNED_OUT', (account) => {
    expect(accountAfterEvent(account, 'SIGNED_OUT', null, NOW)).toEqual(SIGNED_OUT);
  });

  it('is signed out when auth-js has no session and neither do we', () => {
    expect(accountAfterEvent(SIGNED_OUT, 'INITIAL_SESSION', null, NOW)).toEqual(SIGNED_OUT);
    expect(accountAfterEvent(LOADING_ACCOUNT, 'INITIAL_SESSION', null, NOW)).toEqual(SIGNED_OUT);
  });

  it('is offline from the first refresh that gets no answer', () => {
    expect(accountAfterUnreachableRefresh(refreshing, NOW)).toEqual(offline);
    for (const account of [LOADING_ACCOUNT, SIGNED_OUT, offline, live]) {
      expect(accountAfterUnreachableRefresh(account, NOW)).toBe(account);
    }
  });

  it('goes offline while open only once the token has run out', () => {
    const expiry = (live.session?.expires_at ?? 0) * 1000;
    // Inside auth-js's refresh margin. The server still accepts the token.
    expect(accountAfterUnreachableRefresh(live, expiry - 60_000)).toBe(live);
    expect(accountAfterUnreachableRefresh(live, expiry - 1)).toBe(live);
    expect(accountAfterUnreachableRefresh(live, expiry)).toEqual({
      status: 'offline',
      session: live.session,
    });
  });

  it('waits for a token only in the two expired states', () => {
    expect([LOADING_ACCOUNT, SIGNED_OUT, refreshing, offline, live].map(isWaitingForToken)).toEqual(
      [false, false, true, true, false]
    );
  });
});

describe('createAccountStore', () => {
  it('applies an event that beats the storage read after it, not before', async () => {
    const store = createAccountStore();
    let finishRead: (raw: string | null) => void = () => {};
    store.connect({
      readStored: () => new Promise((resolve) => (finishRead = resolve)),
      // The server refused the refresh token before the read came back.
      onAuthEvent: (listener) => listener('SIGNED_OUT', null),
    });
    expect(store.current().status).toBe('loading');
    finishRead(JSON.stringify(EXPIRED));
    await store.ready();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(store.current()).toEqual(SIGNED_OUT);
  });

  it('lets auth-js decide when storage cannot be read', async () => {
    const store = createAccountStore();
    let emit: Parameters<Parameters<typeof store.connect>[0]['onAuthEvent']>[0] = () => {};
    store.connect({
      readStored: () => Promise.reject(new Error('disk')),
      onAuthEvent: (listener) => (emit = listener),
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(store.current().status).toBe('loading');
    emit('INITIAL_SESSION', session());
    expect((await store.ready()).status).toBe('live');
  });
});

/**
 * The rules above rest on how auth-js behaves, so these run the real client
 * against a stored, expired session and a network that fails or refuses.
 */
describe('with the real auth-js', () => {
  const URL_ = 'https://proj.supabase.co';

  function start(fetchImpl: typeof fetch) {
    const key = authStorageKey(URL_);
    const stored = new Map<string, string>([
      [key, JSON.stringify(session({ expires_at: Math.floor(Date.now() / 1000) - 3600 }))],
    ]);
    const storage = {
      getItem: async (k: string) => stored.get(k) ?? null,
      setItem: async (k: string, v: string) => void stored.set(k, v),
      removeItem: async (k: string) => void stored.delete(k),
    };
    const client = createClient(URL_, 'public-key', {
      // No storageKey, so this also checks authStorageKey against the default.
      auth: { storage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
      global: { fetch: fetchImpl },
    });
    const store = createAccountStore();
    store.connect({
      readStored: () => storage.getItem(key),
      onAuthEvent: (listener) => void client.auth.onAuthStateChange(listener),
    });
    return { client, store, stored, key };
  }

  it('is signed in at once offline, and still is after auth-js gives up', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { client, store, stored, key } = start(async () => {
        throw new TypeError('Network request failed');
      });
      // No timer has run: the start does not wait for the refresh.
      expect((await store.ready()).status).toBe('refreshing');
      await vi.advanceTimersByTimeAsync(120_000);
      expect(store.current().status).toBe('offline');
      expect(store.current().session?.user.id).toBe('user-a');
      expect(stored.has(key)).toBe(true);
      await client.auth.stopAutoRefresh();
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it('goes offline when the token runs out while open, and live again after', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const key = authStorageKey(URL_);
      const nowS = () => Math.floor(Date.now() / 1000);
      const expiresAt = nowS() + 100;
      const stored = new Map([[key, JSON.stringify(session({ expires_at: expiresAt }))]]);
      const storage = {
        getItem: async (k: string) => stored.get(k) ?? null,
        setItem: async (k: string, v: string) => void stored.set(k, v),
        removeItem: async (k: string) => void stored.delete(k),
      };
      let reachable = false;
      const json = (body: unknown) =>
        new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
      const network = vi.fn(async (input: RequestInfo | URL) => {
        if (!reachable) throw new TypeError('Network request failed');
        return String(input).includes('/auth/v1/token')
          ? json(session({ access_token: 'new', expires_at: nowS() + 3600 }))
          : json([{ id: 'task' }]);
      });

      // Wired the way supabase.ts wires it.
      const store = createAccountStore();
      const client = createClient(URL_, 'public-key', {
        auth: { storage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
        global: {
          fetch: guardedFetch(network as unknown as typeof fetch, {
            publicKey: 'public-key',
            isSignedIn: () => store.current().session !== null,
            onRefreshUnreachable: store.refreshUnreachable,
          }),
        },
      });
      client.auth.getSession = failFastGetSession(
        client.auth.getSession.bind(client.auth),
        store
      );
      store.connect({
        readStored: () => storage.getItem(key),
        onAuthEvent: (listener) => void client.auth.onAuthStateChange(listener),
      });
      expect((await store.ready()).status).toBe('live');

      // Inside the refresh margin. auth-js has been failing to refresh, and
      // the token is still good.
      await vi.advanceTimersByTimeAsync(95_000);
      expect(network).toHaveBeenCalled();
      expect(store.current().status).toBe('live');

      // Two requests made now wait for auth-js...
      const waiting = Promise.all([
        client.from('tasks').select('*'),
        client.from('projects').select('*'),
      ]);
      // ...and both are answered once the token runs out and a refresh fails.
      await vi.advanceTimersByTimeAsync(35_000);
      expect(store.current()).toMatchObject({
        status: 'offline',
        session: { user: { id: 'user-a' } },
      });
      expect((await waiting).map((r) => r.error?.code)).toEqual(['PGRST301', 'PGRST301']);

      // A request made now is answered without any time passing.
      const { error } = await client.from('tasks').select('*');
      expect(error?.code).toBe('PGRST301');
      expect(stored.has(key)).toBe(true);

      reachable = true;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(store.current().status).toBe('live');
      expect(store.current().session?.access_token).toBe('new');
      expect((await client.from('tasks').select('*')).data).toEqual([{ id: 'task' }]);
      await client.auth.stopAutoRefresh();
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it('is signed out when the server refuses the refresh token', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { client, store, stored, key } = start(
      async () =>
        new Response(JSON.stringify({ code: 'refresh_token_not_found', message: 'gone' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        })
    );
    await vi.waitFor(() => expect(store.current().status).toBe('signed-out'));
    expect(stored.has(key)).toBe(false);
    await client.auth.stopAutoRefresh();
    vi.restoreAllMocks();
  });
});
