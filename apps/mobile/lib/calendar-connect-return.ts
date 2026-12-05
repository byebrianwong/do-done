/**
 * Reading the URL the Google connect flow comes back on.
 *
 * The web app's callback sends the in-app browser to
 * `dodone://calendar/connected?code=…&state=…` (or `?error=…`). The auth
 * session hands that URL to `lib/calendar-connect.ts`, which needs three
 * answers from it: was it this flow's return at all, did Google give a code,
 * and is the state the one this flow started with. The last check stops a
 * stale or foreign return from being finished as if it were the current one.
 *
 * Pure, so the node suite covers it. The query is parsed by hand, because
 * React Native's `URL` does not implement `searchParams` on every version this
 * bundle reaches.
 */

/** The URL the callback sends the browser to. Matches the web app's constant. */
export const CALENDAR_RETURN_URL = 'dodone://calendar/connected';

export type ConnectReturn =
  | { kind: 'code'; code: string }
  | { kind: 'error'; error: string }
  /** A return whose state is not the one this flow started with. */
  | { kind: 'mismatch' }
  /** Not this flow's return URL at all. */
  | { kind: 'other' };

/** The query parameters of a URL, decoded. Later duplicates win. */
export function queryParams(url: string): Record<string, string> {
  const out: Record<string, string> = {};
  const q = url.indexOf('?');
  if (q < 0) return out;
  const hash = url.indexOf('#', q);
  const query = url.slice(q + 1, hash < 0 ? undefined : hash);
  for (const pair of query.split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const rawKey = eq < 0 ? pair : pair.slice(0, eq);
    const rawVal = eq < 0 ? '' : pair.slice(eq + 1);
    try {
      out[decodeURIComponent(rawKey.replace(/\+/g, ' '))] = decodeURIComponent(
        rawVal.replace(/\+/g, ' ')
      );
    } catch {
      // A malformed escape: skip the pair rather than throw.
    }
  }
  return out;
}

/**
 * True when `path` is the connect flow's return, in any of the shapes the OS
 * or the router hands over: the full custom-scheme URL, a triple-slash one, or
 * the bare path.
 */
export function isCalendarReturnPath(path: string): boolean {
  const route = path
    .trim()
    .replace(/^dodone:\/\//i, '')
    .replace(/[?#].*$/, '')
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase();
  return route === 'calendar/connected';
}

export function readConnectReturn(
  url: string,
  expectedState: string
): ConnectReturn {
  if (!isCalendarReturnPath(url)) return { kind: 'other' };
  const q = queryParams(url);
  if (q.error) return { kind: 'error', error: q.error };
  if (!q.code) return { kind: 'error', error: 'no_code' };
  if (q.state !== expectedState) return { kind: 'mismatch' };
  return { kind: 'code', code: q.code };
}

/**
 * What to tell the user when a connection did not go through. Google's own
 * `access_denied` is the user pressing Cancel, which is not an error to dwell
 * on.
 */
export function connectErrorMessage(error: string): string {
  switch (error) {
    case 'access_denied':
      return 'Google Calendar was not connected.';
    case 'invalid_state':
    case 'mismatch':
      return 'That sign-in link expired. Try connecting again.';
    case 'wrong_user':
      return 'That Google sign-in was started from another DoDone account.';
    default:
      return "Couldn't connect Google Calendar. Try again.";
  }
}
