/**
 * What a request does while the access token is expired and not refreshed.
 *
 * supabase-js handles that badly in two ways, and this file covers both:
 *
 * - **It waits.** Every request asks auth-js for a token first. auth-js answers
 *   one caller at a time, and offline each answer takes up to 25 seconds of
 *   failed refreshing. Adding one task is several requests, so quick-add spun
 *   for minutes. `failFastGetSession` answers "no token" at once while the
 *   account is `offline` (see `account.ts`), and answers the callers already
 *   waiting when it goes offline. auth-js's own timer keeps refreshing
 *   meanwhile.
 * - **It sends the request anyway, as an anonymous visitor**, with the project's
 *   public key in place of the token. A read then comes back as an empty list
 *   with no error, which would replace the saved tasks with nothing. A write
 *   answers "no such row", which reads as a refusal. `guardedFetch` answers such
 *   a request itself, the way the server answers an expired token.
 */
import type { AccountStore } from './account-store';

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

export function isAnonymousDataRequest(
  url: string,
  authorization: string | null,
  publicKey: string
): boolean {
  // /auth/v1/ is left alone: signing in and refreshing use the public key.
  return /\/(rest|storage)\/v1\//.test(url) && authorization === `Bearer ${publicKey}`;
}

export function isTokenRefresh(url: string): boolean {
  return /\/auth\/v1\/token\?.*grant_type=refresh_token/.test(url);
}

/**
 * A gateway's answer, which says the auth server was not reached. auth-js
 * treats these three as a network failure too (NETWORK_ERROR_CODES there): it
 * keeps the session and retries.
 */
function isGatewayError(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

/**
 * PostgREST's answer to an expired token. An answer rather than a thrown
 * error, because postgrest-js retries a failed read three times, over seven
 * seconds. The code says the token is the problem, not the write.
 */
function expiredTokenResponse(): Response {
  return new Response(JSON.stringify({ code: 'PGRST301', message: 'JWT expired' }), {
    status: 401,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function guardedFetch(
  baseFetch: typeof fetch,
  options: {
    publicKey: string;
    isSignedIn: () => boolean;
    /** A token refresh got no answer from the server. */
    onRefreshUnreachable: () => void;
  }
): typeof fetch {
  return async (input, init) => {
    const url = urlOf(input);
    const authorization = new Headers(init?.headers).get('Authorization');
    if (
      options.isSignedIn() &&
      isAnonymousDataRequest(url, authorization, options.publicKey)
    ) {
      return expiredTokenResponse();
    }
    if (!isTokenRefresh(url)) return baseFetch(input, init);
    try {
      const response = await baseFetch(input, init);
      if (isGatewayError(response.status)) options.onRefreshUnreachable();
      return response;
    } catch (error) {
      options.onRefreshUnreachable();
      throw error;
    }
  };
}

const NO_TOKEN = { data: { session: null }, error: null } as const;

/**
 * auth-js's `getSession`, except that nobody waits for it while offline.
 *
 * A caller can already be waiting when the account goes offline: the token ran
 * out while auth-js was retrying the refresh. It is answered then, rather than
 * when auth-js gets to it, which can be minutes later.
 */
export function failFastGetSession<T>(
  getSession: () => Promise<T>,
  account: Pick<AccountStore, 'current' | 'subscribe'>
): () => Promise<T | typeof NO_TOKEN> {
  return () => {
    if (account.current().status === 'offline') return Promise.resolve(NO_TOKEN);
    return new Promise((resolve, reject) => {
      const stop = account.subscribe((next) => {
        if (next.status !== 'offline') return;
        stop();
        resolve(NO_TOKEN);
      });
      getSession().then(resolve, reject).finally(stop);
    });
  };
}
