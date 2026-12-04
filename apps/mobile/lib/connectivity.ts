/**
 * What the app does with the phone's connection state, from NetInfo.
 *
 * Two rules, and they use different fields on purpose:
 *
 * - **A send is skipped only when there is no network at all**
 *   (`isConnected === false`): airplane mode, no signal, Wi-Fi and data both
 *   off. A request then cannot leave the phone, so failing at once is right.
 * - **`isInternetReachable === false` only changes the wording of a failure.**
 *   Android sets it from its own internet check, which can be wrong: a network
 *   that blocks that check can still reach Supabase. Refusing to send on it
 *   could block a create that would have worked.
 *
 * `null` means NetInfo does not know yet, and is treated as connected. Most of
 * all on a build without the native module, where nothing is ever known. The
 * request timeout in `fetch-timeout.ts` still covers every case this misses,
 * including the common one: a dead connection the phone still thinks is fine.
 */

export interface Connectivity {
  isConnected: boolean | null;
  isInternetReachable: boolean | null;
}

/** True when a request has no way to leave the phone. */
export function isOffline(state: Connectivity | null): boolean {
  return state?.isConnected === false;
}

export const OFFLINE_MESSAGE =
  "No internet connection. Your task wasn't added. Try again once you're back online.";

export const CREATE_FAILED_MESSAGE =
  "Couldn't add the task. Check your connection and try again.";

/**
 * The line shown under the composer when a create fails. Read the state at the
 * moment of failure, not at the tap: a timeout can take 20 seconds, and the
 * connection may have dropped during it.
 */
export function createFailureMessage(state: Connectivity | null): string {
  if (isOffline(state) || state?.isInternetReachable === false) {
    return OFFLINE_MESSAGE;
  }
  return CREATE_FAILED_MESSAGE;
}
