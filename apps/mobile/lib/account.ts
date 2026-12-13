/**
 * Who the app treats as signed in. Pure, so the node suite covers it; the
 * live value is in `account-store.ts`.
 *
 * supabase-js answers "no session" for two different things. One is a person
 * who is signed out. The other is a person whose access token has expired
 * while the phone has no network: `getSession()` tries to refresh the token,
 * gives up after about 25 seconds, and returns null. Their session is still in
 * AsyncStorage, and auth-js keeps trying to refresh it. An access token lasts
 * an hour, so this is every offline start more than an hour after the last one.
 *
 * The app used to read both as signed out, so starting it offline showed the
 * login screen and deleted the saved lists.
 *
 * What tells them apart is the stored session. auth-js removes it when someone
 * signs out or the server refuses the refresh token, and says so with a
 * SIGNED_OUT event. It leaves it in place when only the network failed. So:
 *
 * - **At launch the stored session decides**, read straight from storage. The
 *   app opens at once instead of waiting for the refresh.
 * - **After that only SIGNED_OUT signs the person out.** Any other event that
 *   carries no session changes nothing about who they are.
 */
import type { AuthChangeEvent, Session } from '@supabase/supabase-js';

export type AccountStatus =
  /** Storage has not been read yet. */
  | 'loading'
  | 'signed-out'
  /** Signed in, with an expired token that auth-js is refreshing now. */
  | 'refreshing'
  /** Signed in, with an expired token that could not be refreshed yet. */
  | 'offline'
  /** Signed in, with a token the server will accept. */
  | 'live';

export interface Account {
  status: AccountStatus;
  /** Set in every status but `loading` and `signed-out`. */
  session: Session | null;
}

export const LOADING_ACCOUNT: Account = { status: 'loading', session: null };
const SIGNED_OUT: Account = { status: 'signed-out', session: null };

/**
 * Signed in, but holding a token the server would refuse. The app shows what
 * it has saved and sends no reads until the token is refreshed.
 */
export function isWaitingForToken(account: Account): boolean {
  return account.status === 'refreshing' || account.status === 'offline';
}

/**
 * How close to its expiry auth-js refreshes a token (EXPIRY_MARGIN_MS there).
 * Inside this margin `getSession()` refreshes before it answers, so the token
 * counts as expired here too.
 */
const EXPIRY_MARGIN_MS = 90_000;

/**
 * The key supabase-js keeps the session under. Passed to `createClient` as
 * well, so the client and this file cannot disagree. It has to stay what
 * supabase-js picks by default: a different key would sign everyone out.
 */
export function authStorageKey(supabaseUrl: string): string {
  return `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`;
}

/**
 * The stored session, or null when there is none worth trusting. Checks the
 * fields auth-js checks, plus the user's id: without the id there is no way to
 * tell whose saved lists these are.
 */
export function parseStoredSession(raw: string | null): Session | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const s = value as Partial<Session>;
  const valid =
    typeof s.access_token === 'string' &&
    typeof s.refresh_token === 'string' &&
    typeof s.expires_at === 'number' &&
    typeof s.user?.id === 'string';
  return valid ? (value as Session) : null;
}

/** The account at launch, from what is in storage. */
export function accountFromStorage(raw: string | null, now: number): Account {
  const session = parseStoredSession(raw);
  if (!session) return SIGNED_OUT;
  const expired = (session.expires_at ?? 0) * 1000 - now < EXPIRY_MARGIN_MS;
  return { status: expired ? 'refreshing' : 'live', session };
}

/** The account after an auth-js event. */
export function accountAfterEvent(
  account: Account,
  event: AuthChangeEvent,
  session: Session | null
): Account {
  if (session) return { status: 'live', session };
  if (event === 'SIGNED_OUT' || !account.session) return SIGNED_OUT;
  // INITIAL_SESSION with no session, while we hold one: auth-js could not
  // refresh the token. If the server had refused it, SIGNED_OUT came first.
  return accountAfterUnreachableRefresh(account);
}

/**
 * The account after a refresh request got no answer. This is the first sign
 * of an offline start; auth-js itself goes on retrying for most of a minute
 * before it says anything. A token that is still good is not affected.
 */
export function accountAfterUnreachableRefresh(account: Account): Account {
  return account.status === 'refreshing'
    ? { status: 'offline', session: account.session }
    : account;
}
