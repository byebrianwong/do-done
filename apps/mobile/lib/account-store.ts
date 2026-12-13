/**
 * The signed-in account, held once for the whole app. The rules are in
 * `account.ts`. `supabase.ts` connects it to storage and to auth-js.
 *
 * Read this, not `supabase.auth.getSession()`, to ask *who* is signed in.
 * `getSession()` answers null when the token has expired and the phone is
 * offline. Call it only for a token to send.
 *
 * A module store rather than React state, because the query persister, the
 * widgets and the watch sync need it outside the React tree.
 */
import { useSyncExternalStore } from 'react';
import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import {
  LOADING_ACCOUNT,
  accountAfterEvent,
  accountAfterUnreachableRefresh,
  accountFromStorage,
  type Account,
} from './account';

type AuthListener = (event: AuthChangeEvent, session: Session | null) => void;

export interface AccountSource {
  /** The raw stored session, or null. */
  readStored: () => Promise<string | null>;
  /** `supabase.auth.onAuthStateChange`. */
  onAuthEvent: (listener: AuthListener) => void;
}

export function createAccountStore() {
  let current: Account = LOADING_ACCOUNT;
  const listeners = new Set<(account: Account) => void>();

  function publish(next: Account) {
    if (next === current) return;
    current = next;
    for (const listener of [...listeners]) listener(next);
  }

  const subscribe = (listener: (account: Account) => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  return {
    current: (): Account => current,
    subscribe,

    /** The account once storage has been read. Never waits for the network. */
    ready(): Promise<Account> {
      if (current.status !== 'loading') return Promise.resolve(current);
      return new Promise((resolve) => {
        const stop = subscribe((account) => {
          stop();
          resolve(account);
        });
      });
    },

    /** Start following storage and auth-js. Called once, by `supabase.ts`. */
    connect(source: AccountSource): void {
      // Events are applied after the stored session, in the order they came.
      // One that overtook it (a refused token, say) would be undone by it.
      const stored = source.readStored().then(
        (raw) => publish(accountFromStorage(raw, Date.now())),
        () => {
          // Unreadable storage says nothing about who is signed in. Stay
          // `loading`; auth-js's first event decides.
        }
      );
      source.onAuthEvent((event, session) => {
        void stored.then(() => publish(accountAfterEvent(current, event, session, Date.now())));
      });
    },

    /** A token refresh got no answer. Called by `signed-in-fetch.ts`. */
    refreshUnreachable(): void {
      publish(accountAfterUnreachableRefresh(current, Date.now()));
    },

    /** Sign out here and now, ahead of auth-js. See `sign-out.ts`. */
    forget(): void {
      publish(accountAfterEvent(current, 'SIGNED_OUT', null, Date.now()));
    },
  };
}

export type AccountStore = ReturnType<typeof createAccountStore>;

export const accountStore = createAccountStore();

export function useAccount(): Account {
  return useSyncExternalStore(
    accountStore.subscribe,
    accountStore.current,
    accountStore.current
  );
}
