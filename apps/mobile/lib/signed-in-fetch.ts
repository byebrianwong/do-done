/**
 * Stops a request from going out as nobody while someone is signed in.
 *
 * supabase-js sends the project's public key in place of an access token it
 * does not have. The database then sees an anonymous visitor. A read comes
 * back as an empty list with no error, which would replace the saved tasks
 * with nothing. A write answers "no such row", which reads as a refusal.
 *
 * That happens when the token has expired, the refresh failed, and the network
 * came back just before the request went out. Failing the request instead makes
 * it an ordinary network error, which every caller already handles.
 */

export function isAnonymousDataRequest(
  url: string,
  authorization: string | null,
  publicKey: string
): boolean {
  // /auth/v1/ is left alone: signing in and refreshing use the public key.
  return /\/(rest|storage)\/v1\//.test(url) && authorization === `Bearer ${publicKey}`;
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

export function refuseAnonymousRequests(
  baseFetch: typeof fetch,
  { publicKey, isSignedIn }: { publicKey: string; isSignedIn: () => boolean }
): typeof fetch {
  return (input, init) => {
    const authorization = new Headers(init?.headers).get('Authorization');
    if (isSignedIn() && isAnonymousDataRequest(urlOf(input), authorization, publicKey)) {
      return Promise.reject(new TypeError('Network request failed: sign-in not refreshed yet'));
    }
    return baseFetch(input, init);
  };
}
