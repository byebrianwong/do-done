/**
 * A time limit on every request the Supabase client makes.
 *
 * Without one, a request on a dead connection waits forever. On Android that
 * happens after the phone sleeps or switches networks: the socket is gone but
 * nothing reports it. One stuck request is enough to stall the whole client,
 * because supabase-js runs every session read through one in-process lock
 * (`pendingInLock` in auth-js). If the request stuck is a token refresh, it
 * holds that lock, and every later call (each database request reads the
 * session first) queues behind it. The quick-add composer then spins on Add
 * or expand and never finishes.
 *
 * With a limit the stuck request fails, the lock is released, and the next
 * call goes out on a fresh connection.
 */

/** Ordinary reads and writes. Long enough for a slow mobile connection. */
export const REQUEST_TIMEOUT_MS = 20_000;

/**
 * Storage uploads and downloads. A voice note or a photo can be up to 10 MB,
 * which can take more than a minute on a weak connection.
 */
export const STORAGE_TIMEOUT_MS = 120_000;

/** Which limit applies to a request, from its URL. */
export function requestTimeoutMs(url: string): number {
  return url.includes('/storage/v1/') ? STORAGE_TIMEOUT_MS : REQUEST_TIMEOUT_MS;
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/**
 * Wrap a fetch so each request is aborted once its time limit passes. A
 * signal the caller passed still works: aborting it aborts the request too.
 */
export function fetchWithTimeout(
  baseFetch: typeof fetch,
  timeoutFor: (url: string) => number = requestTimeoutMs
): typeof fetch {
  return (input, init) => {
    const controller = new AbortController();
    const callerSignal = init?.signal;
    const onCallerAbort = () => controller.abort();
    if (callerSignal) {
      if (callerSignal.aborted) controller.abort();
      else callerSignal.addEventListener('abort', onCallerAbort);
    }
    const timer = setTimeout(() => controller.abort(), timeoutFor(urlOf(input)));
    return baseFetch(input, { ...init, signal: controller.signal }).finally(() => {
      clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
    });
  };
}
