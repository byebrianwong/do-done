import { describe, expect, it, vi } from 'vitest';
import {
  CREATE_FAILED_MESSAGE,
  OFFLINE_MESSAGE,
  createFailureMessage,
  isOffline,
} from './connectivity';
import { createConnectivityWatch, type NetInfoLike } from './connectivity-watch';

describe('isOffline', () => {
  it('is true only when there is no network at all', () => {
    expect(isOffline({ isConnected: false, isInternetReachable: false })).toBe(true);
    expect(isOffline({ isConnected: false, isInternetReachable: null })).toBe(true);
  });

  it('does not block a send on the internet check alone', () => {
    // Android's check can fail on a network that still reaches Supabase.
    expect(isOffline({ isConnected: true, isInternetReachable: false })).toBe(false);
  });

  it('treats an unknown state as connected', () => {
    expect(isOffline(null)).toBe(false);
    expect(isOffline({ isConnected: null, isInternetReachable: null })).toBe(false);
  });
});

describe('createFailureMessage', () => {
  it('says there is no internet when the phone knows it', () => {
    expect(createFailureMessage({ isConnected: false, isInternetReachable: null })).toBe(
      OFFLINE_MESSAGE
    );
    expect(createFailureMessage({ isConnected: true, isInternetReachable: false })).toBe(
      OFFLINE_MESSAGE
    );
  });

  it('falls back to the general message otherwise', () => {
    expect(createFailureMessage(null)).toBe(CREATE_FAILED_MESSAGE);
    expect(createFailureMessage({ isConnected: true, isInternetReachable: true })).toBe(
      CREATE_FAILED_MESSAGE
    );
    expect(createFailureMessage({ isConnected: true, isInternetReachable: null })).toBe(
      CREATE_FAILED_MESSAGE
    );
  });

  it('never uses the word "due"', () => {
    expect(OFFLINE_MESSAGE).not.toMatch(/\bdue\b/i);
    expect(CREATE_FAILED_MESSAGE).not.toMatch(/\bdue\b/i);
  });
});

/** A stand-in NetInfo whose state the test pushes. */
function fakeNetInfo() {
  let listener:
    | ((s: { isConnected: boolean | null; isInternetReachable: boolean | null }) => void)
    | undefined;
  const netInfo: NetInfoLike = {
    addEventListener: vi.fn((l) => {
      listener = l;
      return () => {};
    }),
  };
  return {
    netInfo,
    push: (isConnected: boolean | null, isInternetReachable: boolean | null) =>
      listener?.({ isConnected, isInternetReachable }),
  };
}

describe('createConnectivityWatch', () => {
  it('reports nothing before NetInfo does', () => {
    const { netInfo } = fakeNetInfo();
    const watch = createConnectivityWatch(() => netInfo);
    watch.start();
    expect(watch.current()).toBeNull();
  });

  it('keeps the latest state NetInfo reported', () => {
    const { netInfo, push } = fakeNetInfo();
    const watch = createConnectivityWatch(() => netInfo);
    watch.start();
    push(true, true);
    push(false, false);
    expect(watch.current()).toEqual({ isConnected: false, isInternetReachable: false });
  });

  it('subscribes once however many times it is started', () => {
    const { netInfo } = fakeNetInfo();
    const load = vi.fn(() => netInfo);
    const watch = createConnectivityWatch(load);
    watch.start();
    watch.start();
    expect(load).toHaveBeenCalledTimes(1);
    expect(netInfo.addEventListener).toHaveBeenCalledTimes(1);
  });

  it('stays unknown on a build without the native module', () => {
    // NetInfo throws on import there, which the real loader turns into null.
    const watch = createConnectivityWatch(() => null);
    watch.start();
    expect(watch.current()).toBeNull();
    expect(isOffline(watch.current())).toBe(false);
  });

  it('stays unknown when subscribing throws', () => {
    const watch = createConnectivityWatch(() => ({
      addEventListener: () => {
        throw new Error('no emitter');
      },
    }));
    expect(() => watch.start()).not.toThrow();
    expect(watch.current()).toBeNull();
  });
});
