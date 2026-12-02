/**
 * Keeps the latest NetInfo state where a tap can read it without waiting.
 *
 * NetInfo is a native module, so it reaches a phone only with a fresh
 * `eas build`. Its JS throws on import when the module is missing, and this
 * bundle also goes out over OTA to builds that predate it. So it is required
 * lazily inside a try: on an older build the require fails, the state stays
 * null, and every caller treats null as "connected" (see `connectivity.ts`).
 * Importing it at the top of a file would crash the whole app on those builds.
 *
 * NetInfo uses Android's own check for whether the internet is reachable
 * (`useNativeReachability` is on by default), so watching sends no requests of
 * its own.
 */
import type { Connectivity } from './connectivity';

type NetInfoModule = typeof import('@react-native-community/netinfo');

/** The part of NetInfo this file uses. */
export interface NetInfoLike {
  addEventListener(
    listener: (state: {
      isConnected: boolean | null;
      isInternetReachable: boolean | null;
    }) => void
  ): unknown;
}

function loadNetInfo(): NetInfoLike | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@react-native-community/netinfo') as NetInfoModule;
    return mod.default;
  } catch {
    return null;
  }
}

/**
 * A watch over one loader. The app uses the single one below; tests build
 * their own with a stand-in loader, since vitest does not intercept `require`.
 */
export function createConnectivityWatch(load: () => NetInfoLike | null) {
  let latest: Connectivity | null = null;
  let started = false;

  return {
    /**
     * Start listening, once. Safe to call from every mount: later calls do
     * nothing. The subscription lasts as long as the JS runtime, which is
     * what a value read on every create needs.
     */
    start(): void {
      if (started) return;
      started = true;
      const netInfo = load();
      if (!netInfo) return;
      try {
        netInfo.addEventListener((state) => {
          latest = {
            isConnected: state.isConnected,
            isInternetReachable: state.isInternetReachable,
          };
        });
      } catch {
        // A module that loads but cannot subscribe leaves the state unknown,
        // which is the same as not having it.
      }
    },
    /** The last state NetInfo reported, or null if it has reported nothing. */
    current(): Connectivity | null {
      return latest;
    },
  };
}

const watch = createConnectivityWatch(loadNetInfo);

export const startConnectivityWatch = watch.start;
export const currentConnectivity = watch.current;
