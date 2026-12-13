import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthChangeEvent, Session } from '@supabase/supabase-js';

/**
 * The persisted query cache is what stops a cold start from opening on "no
 * tasks". What this suite guards is the part that can't be seen on a device
 * until it's already wrong: *whose* tasks come back.
 *
 * The ownership check lives inside `restoreClient` rather than in the auth
 * listener on purpose — restore and the auth event resolve independently, so
 * clearing after the fact is a race the previous user's data can win. These
 * tests pin that placement: restore itself refuses, before anything is handed
 * to the query client.
 *
 * Native seams stood in for here: AsyncStorage (no device), the storage
 * persister it wraps, the Supabase client, and the query client itself. The
 * account store is the real one, fed a stored session and auth events.
 */

const CACHE_KEY = 'dodone.query-cache.v1';
const OWNER_KEY = 'dodone.query-cache.owner';

const h = vi.hoisted(() => {
  const store = new Map<string, string>();
  const snapshot = { timestamp: 1, buster: '', clientState: {} };
  return {
    store,
    snapshot,
    asyncStorage: {
      getItem: vi.fn(async (k: string) => store.get(k) ?? null),
      setItem: vi.fn(async (k: string, v: string) => {
        store.set(k, v);
      }),
      removeItem: vi.fn(async (k: string) => {
        store.delete(k);
      }),
    },
    inner: {
      persistClient: vi.fn(async () => {}),
      restoreClient: vi.fn(async () => snapshot),
      removeClient: vi.fn(async () => {
        store.delete(CACHE_KEY);
      }),
    },
    auth: { stored: null as string | null },
    queryClient: { clear: vi.fn() },
  };
});

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: h.asyncStorage,
}));

vi.mock('@tanstack/query-async-storage-persister', () => ({
  createAsyncStoragePersister: () => h.inner,
}));

// The account store is connected below, per test.
vi.mock('./supabase', () => ({}));

vi.mock('./query-client', () => ({ queryClient: h.queryClient }));

const HOUR_S = 3600;

/** A session the way supabase-js stores it. */
function session(userId: string, expiresInS = HOUR_S): Session {
  return {
    access_token: 'a',
    refresh_token: 'r',
    token_type: 'bearer',
    expires_in: HOUR_S,
    expires_at: Math.floor(Date.now() / 1000) + expiresInS,
    user: { id: userId },
  } as Session;
}

function signInAs(userId: string, expiresInS?: number) {
  h.auth.stored = JSON.stringify(session(userId, expiresInS));
}

/** Let the store's promises and the listener's storage calls finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Re-import with a fresh module registry; `window` makes the module think it's on a device. */
async function loadPersist() {
  vi.resetModules();
  (globalThis as { window?: unknown }).window = {};
  const persist = await import('./query-persist');
  const { accountStore } = await import('./account-store');
  const { onlineManager } = await import('@tanstack/react-query');
  let emit: (event: AuthChangeEvent, session: Session | null) => void = () => {};
  accountStore.connect({
    readStored: async () => h.auth.stored,
    onAuthEvent: (listener) => {
      emit = listener;
    },
  });
  return {
    ...persist,
    accountStore,
    onlineManager,
    async emit(event: AuthChangeEvent, next: Session | null) {
      emit(event, next);
      await settle();
    },
  };
}

beforeEach(() => {
  h.store.clear();
  h.auth.stored = null;
  vi.clearAllMocks();
  h.inner.removeClient.mockImplementation(async () => {
    h.store.delete(CACHE_KEY);
  });
});

describe('queryPersister.restoreClient', () => {
  it('returns the snapshot when it belongs to the signed-in user', async () => {
    h.store.set(OWNER_KEY, 'user-a');
    signInAs('user-a');
    const { queryPersister } = await loadPersist();

    await expect(queryPersister.restoreClient()).resolves.toBe(h.snapshot);
    expect(h.inner.removeClient).not.toHaveBeenCalled();
  });

  it('refuses — and drops — a snapshot written by a different account', async () => {
    h.store.set(OWNER_KEY, 'user-a');
    signInAs('user-b');
    const { queryPersister } = await loadPersist();

    await expect(queryPersister.restoreClient()).resolves.toBeUndefined();
    expect(h.inner.restoreClient).not.toHaveBeenCalled();
    expect(h.inner.removeClient).toHaveBeenCalled();
    expect(h.store.has(OWNER_KEY)).toBe(false);
  });

  it('restores nothing while signed out', async () => {
    h.store.set(OWNER_KEY, 'user-a');
    const { queryPersister } = await loadPersist();

    await expect(queryPersister.restoreClient()).resolves.toBeUndefined();
    expect(h.inner.restoreClient).not.toHaveBeenCalled();
  });

  it('restores nothing on a first run', async () => {
    signInAs('user-a');
    const { queryPersister } = await loadPersist();

    await expect(queryPersister.restoreClient()).resolves.toBeUndefined();
    expect(h.inner.restoreClient).not.toHaveBeenCalled();
  });

  it('never hands over another account’s lists, however late the restore runs', async () => {
    // The marker is stamped with the new account as soon as it is known, which
    // is before the provider mounts. The old lists have to be gone by then.
    h.store.set(OWNER_KEY, 'user-a');
    h.store.set(CACHE_KEY, 'user-a’s tasks');
    signInAs('user-b');
    h.inner.removeClient.mockImplementation(async () => {
      // The marker must still name the old account while this runs.
      expect(h.store.get(OWNER_KEY)).not.toBe('user-b');
      h.store.delete(CACHE_KEY);
    });
    await loadPersist();
    await settle();

    expect(h.store.get(OWNER_KEY)).toBe('user-b');
    expect(h.store.has(CACHE_KEY)).toBe(false);
  });
});

describe('starting offline with an expired token', () => {
  beforeEach(() => {
    h.store.set(OWNER_KEY, 'user-a');
    h.store.set(CACHE_KEY, 'anything');
    signInAs('user-a', -HOUR_S);
  });

  it('restores the saved lists and keeps them when the refresh fails', async () => {
    const { queryPersister, emit } = await loadPersist();
    await expect(queryPersister.restoreClient()).resolves.toBe(h.snapshot);

    // What auth-js says once it gives up on the network.
    await emit('INITIAL_SESSION', null);

    expect(h.queryClient.clear).not.toHaveBeenCalled();
    expect(h.store.has(CACHE_KEY)).toBe(true);
    expect(h.store.get(OWNER_KEY)).toBe('user-a');
  });

  it('refuses them when the stored session is someone else’s', async () => {
    signInAs('user-b', -HOUR_S);
    const { queryPersister } = await loadPersist();
    await expect(queryPersister.restoreClient()).resolves.toBeUndefined();
    expect(h.inner.restoreClient).not.toHaveBeenCalled();
  });

  it('pauses the queries until the token is refreshed', async () => {
    const { queryPersister, emit, onlineManager } = await loadPersist();
    await queryPersister.restoreClient();
    expect(onlineManager.isOnline()).toBe(false);
    await emit('INITIAL_SESSION', null);
    expect(onlineManager.isOnline()).toBe(false);
    await emit('TOKEN_REFRESHED', session('user-a'));
    expect(onlineManager.isOnline()).toBe(true);
  });

  it('drops them when the server refuses the refresh token', async () => {
    const { emit, onlineManager } = await loadPersist();
    await emit('SIGNED_OUT', null);
    expect(h.queryClient.clear).toHaveBeenCalled();
    expect(h.store.has(OWNER_KEY)).toBe(false);
    expect(onlineManager.isOnline()).toBe(true);
  });
});

describe('a token that runs out while the app is open', () => {
  it('pauses the queries and keeps the lists until it is refreshed', async () => {
    h.store.set(OWNER_KEY, 'user-a');
    h.store.set(CACHE_KEY, 'anything');
    signInAs('user-a', 60);
    const { accountStore, emit, onlineManager } = await loadPersist();
    await accountStore.ready();
    await emit('INITIAL_SESSION', session('user-a', 1));
    expect(onlineManager.isOnline()).toBe(true);

    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10_000);
    accountStore.refreshUnreachable();
    clock.mockRestore();
    await settle();
    expect(accountStore.current().status).toBe('offline');
    expect(onlineManager.isOnline()).toBe(false);
    expect(h.queryClient.clear).not.toHaveBeenCalled();
    expect(h.store.has(CACHE_KEY)).toBe(true);

    await emit('TOKEN_REFRESHED', session('user-a'));
    expect(onlineManager.isOnline()).toBe(true);
  });
});

describe('auth changes', () => {
  it('drops the snapshot and the in-memory cache on sign-out', async () => {
    h.store.set(OWNER_KEY, 'user-a');
    h.store.set(CACHE_KEY, 'anything');
    signInAs('user-a');
    const { emit } = await loadPersist();

    await emit('SIGNED_OUT', null);

    expect(h.queryClient.clear).toHaveBeenCalled();
    expect(h.inner.removeClient).toHaveBeenCalled();
    expect(h.store.has(OWNER_KEY)).toBe(false);
  });

  it('stamps the owner on sign-in so the next launch may restore', async () => {
    const { emit } = await loadPersist();

    await emit('SIGNED_IN', session('user-a'));

    expect(h.store.get(OWNER_KEY)).toBe('user-a');
  });

  it('leaves a returning user’s cache alone', async () => {
    h.store.set(OWNER_KEY, 'user-a');
    signInAs('user-a');
    const { emit } = await loadPersist();

    await emit('INITIAL_SESSION', session('user-a'));

    expect(h.queryClient.clear).not.toHaveBeenCalled();
    expect(h.inner.removeClient).not.toHaveBeenCalled();
  });
});

describe('persistOptions', () => {
  it('drops a snapshot older than a day rather than showing it', async () => {
    const { persistOptions, CACHE_MAX_AGE_MS } = await loadPersist();
    expect(CACHE_MAX_AGE_MS).toBe(24 * 60 * 60 * 1000);
    expect(persistOptions.maxAge).toBe(CACHE_MAX_AGE_MS);
  });

  it('persists task lists but not per-keystroke search results', async () => {
    const { persistOptions } = await loadPersist();
    const should = persistOptions.dehydrateOptions.shouldDehydrateQuery;
    const query = (queryKey: readonly unknown[], status: string) =>
      ({ queryKey, state: { status, data: [] } }) as never;

    expect(should(query(['tasks', 'list', 'today'], 'success'))).toBe(true);
    expect(should(query(['projects', 'withCounts'], 'success'))).toBe(true);
    expect(should(query(['tasks', 'search', 'milk'], 'success'))).toBe(false);
  });

  // Offline every refetch fails, and ticking a task off causes one. Dropping the
  // list then left the next offline launch with nothing to open on.
  it('keeps the rows of a list whose last refetch failed, for a day', async () => {
    const { persistOptions, CACHE_MAX_AGE_MS } = await loadPersist();
    const should = persistOptions.dehydrateOptions.shouldDehydrateQuery;
    const failed = (data: unknown, age: number) =>
      ({
        queryKey: ['tasks', 'list', 'today'],
        state: { status: 'error', data, dataUpdatedAt: Date.now() - age },
      }) as never;

    expect(should(failed([{ id: 'a' }], 60_000))).toBe(true);
    expect(should(failed([{ id: 'a' }], CACHE_MAX_AGE_MS + 1))).toBe(false);
    // Never loaded, so there is nothing to show.
    expect(should(failed(undefined, 0))).toBe(false);
  });

  it('keeps the Map-holding queries out by key, whatever their data', async () => {
    const { persistOptions } = await loadPersist();
    const should = persistOptions.dehydrateOptions.shouldDehydrateQuery;
    const query = (queryKey: readonly unknown[]) =>
      ({ queryKey, state: { status: 'success', data: {} } }) as never;
    // A Map restored from JSON arrives as `{}`, so the data alone cannot say.
    expect(should(query(['lists', 'counts']))).toBe(false);
    expect(should(query(['aisle-terms']))).toBe(false);
    expect(should(query(['suggestions', 'index']))).toBe(false);
  });
});

describe('holdsMapOrSet', () => {
  // The backstop behind the key filter. Cheap enough for every save because it
  // never walks an array; query-persist-keys.test.ts covers the filter itself.
  it('finds a Map or a Set as the data', async () => {
    const { holdsMapOrSet } = await loadPersist();
    expect(holdsMapOrSet(new Map([['a', 1]]))).toBe(true);
    expect(holdsMapOrSet(new Set([1]))).toBe(true);
  });

  it('finds one held directly by a plain object, like SuggestionIndex', async () => {
    const { holdsMapOrSet } = await loadPersist();
    expect(holdsMapOrSet({ projectByToken: new Map(), rowCount: 3 })).toBe(true);
  });

  it('does not walk arrays, so a task list costs nothing', async () => {
    const { holdsMapOrSet } = await loadPersist();
    expect(holdsMapOrSet([{ id: 'a', tags: ['x'] }])).toBe(false);
    expect(holdsMapOrSet([new Map()])).toBe(false);
    expect(holdsMapOrSet(null)).toBe(false);
    expect(holdsMapOrSet(undefined)).toBe(false);
  });

  it('keeps a Map-holding query out of the snapshot even under an unknown key', async () => {
    const { persistOptions } = await loadPersist();
    const should = persistOptions.dehydrateOptions.shouldDehydrateQuery;
    const query = {
      queryKey: ['something', 'new'],
      state: { status: 'success', data: new Map([['id', 1]]) },
    };
    expect(should(query as never)).toBe(false);
  });
});
