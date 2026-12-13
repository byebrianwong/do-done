/**
 * Signing out of this phone, including with no network.
 *
 * auth-js's own `signOut` tells the server first, and when that fails it
 * returns the error and keeps the session. So offline it does nothing, and the
 * Sign out button looked broken. Here the stored session is removed either way.
 * What is lost offline is only the server's record: the refresh token stays
 * valid there, but this phone no longer has it.
 */
import { accountStore, type AccountStore } from './account-store';
import { isWaitingForToken } from './account';
import { authStorage, AUTH_STORAGE_KEY, supabase } from './supabase';

interface SignOutDeps {
  account: Pick<AccountStore, 'current' | 'forget'>;
  /** auth-js's `signOut`, for this phone only. */
  signOut: () => Promise<{ error: unknown }>;
  removeStoredSession: () => Promise<void>;
}

export async function signOutOfPhone(deps: SignOutDeps): Promise<void> {
  // With an expired token auth-js first waits for the refresh it is busy
  // with, which takes most of a minute offline. Leave now, and let the call
  // below finish the job when auth-js gets to it.
  if (isWaitingForToken(deps.account.current())) {
    await deps.removeStoredSession();
    deps.account.forget();
  }
  const { error } = await deps.signOut();
  if (!error) return;
  await deps.removeStoredSession();
  deps.account.forget();
  // With nothing stored this needs no network. It clears what auth-js keeps
  // beside the session and announces SIGNED_OUT.
  await deps.signOut();
}

export function signOut(): Promise<void> {
  return signOutOfPhone({
    account: accountStore,
    // This phone only. The default scope is 'global', which revokes every
    // session the person has. This Supabase project is shared with the pantry
    // app, and so are its users, so a global sign-out here would also sign
    // them out of the pantry app and out of DoDone on the web.
    signOut: () => supabase.auth.signOut({ scope: 'local' }),
    removeStoredSession: () => authStorage.removeItem(AUTH_STORAGE_KEY),
  });
}
