/**
 * Reading the URL Supabase sends the phone back to after Google sign-in.
 *
 * The app asks Supabase to return to `dodone://auth-callback`. The client uses
 * the PKCE flow, so a successful return carries `?code=…`, which
 * `exchangeCodeForSession` swaps for a session. A failed one carries `error`
 * and `error_description`. The token form (`#access_token=…`) is what the
 * implicit flow returns; it is read too, so the screen still signs in if the
 * flow is ever switched back.
 *
 * Pure, so the node suite covers it. It does not use `URL` or
 * `URLSearchParams`: a custom-scheme URL parses differently between engines,
 * and React Native only has them through a polyfill.
 */

/** Where Supabase returns the phone. Must be in the project's redirect allowlist. */
export const AUTH_CALLBACK_URL = 'dodone://auth-callback';

export type AuthCallback =
  | { kind: 'code'; code: string }
  | { kind: 'tokens'; accessToken: string; refreshToken: string }
  | { kind: 'error'; message: string }
  | { kind: 'none' };

function decode(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return value;
  }
}

function parseParams(part: string): Map<string, string> {
  const params = new Map<string, string>();
  for (const pair of part.split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const key = decode(eq < 0 ? pair : pair.slice(0, eq));
    const value = eq < 0 ? '' : decode(pair.slice(eq + 1));
    if (key && !params.has(key)) params.set(key, value);
  }
  return params;
}

/**
 * The query and the fragment, merged. The fragment wins a clash, because the
 * implicit flow puts its answer there and leaves the query as it was sent.
 */
function callbackParams(url: string): Map<string, string> {
  const hash = url.indexOf('#');
  const beforeHash = hash < 0 ? url : url.slice(0, hash);
  const fragment = hash < 0 ? '' : url.slice(hash + 1);
  const q = beforeHash.indexOf('?');
  const query = q < 0 ? '' : beforeHash.slice(q + 1);
  const merged = parseParams(query);
  for (const [key, value] of parseParams(fragment)) merged.set(key, value);
  return merged;
}

export function parseAuthCallback(url: string): AuthCallback {
  const params = callbackParams(url);

  // An error is checked first: Supabase can send one alongside an empty code.
  const error = params.get('error_description') || params.get('error');
  if (error) return { kind: 'error', message: error };

  const code = params.get('code');
  if (code) return { kind: 'code', code };

  const accessToken = params.get('access_token');
  const refreshToken = params.get('refresh_token');
  if (accessToken && refreshToken) {
    return { kind: 'tokens', accessToken, refreshToken };
  }

  return { kind: 'none' };
}

/**
 * True when a system link is the sign-in return. `app/+native-intent.tsx`
 * uses it to keep Expo Router from navigating to a route that does not exist.
 *
 * Accepts the same shapes `agendaModeForSystemPath` does: `dodone://…`
 * (where the route is the host), `dodone:///…`, and a bare path.
 */
export function isAuthCallbackPath(path: string): boolean {
  let rest = path.trim();
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(rest);
  if (scheme) {
    if (/^https?$/i.test(scheme[1])) return false;
    rest = rest.slice(scheme[0].length);
  }
  const route = rest
    .replace(/[?#].*$/, '')
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase();
  return route === 'auth-callback';
}
