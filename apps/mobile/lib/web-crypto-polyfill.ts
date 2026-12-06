/**
 * Gives Supabase auth `crypto.getRandomValues` and `crypto.subtle.digest`,
 * backed by `expo-crypto`, so PKCE sign-in sends an S256 challenge instead of
 * "plain". See `web-crypto.ts` for why.
 *
 * Import this before `createClient` runs. auth-js reads the global `crypto`
 * when a sign-in starts, so it only has to exist by then, but importing it
 * first in `supabase.ts` makes that hold for every entry point, the widget's
 * headless task included.
 *
 * `expo-crypto` is a native module, so it is only in builds made after it was
 * added. Its JS throws at import when the native half is missing, so it is
 * checked with `requireOptionalNativeModule` and required lazily. On an older
 * build nothing is installed and auth-js keeps using "plain", as before.
 */
import { requireOptionalNativeModule } from 'expo';
import { installWebCrypto, type CryptoProvider, type InstallResult } from './web-crypto';

function expoCryptoProvider(): CryptoProvider | null {
  try {
    if (requireOptionalNativeModule('ExpoCrypto') == null) return null;
    const ExpoCrypto = require('expo-crypto') as typeof import('expo-crypto');
    return {
      getRandomValues: (array) => {
        ExpoCrypto.getRandomValues(array as unknown as Parameters<typeof ExpoCrypto.getRandomValues>[0]);
        return array;
      },
      digestSha256: (data) =>
        ExpoCrypto.digest(ExpoCrypto.CryptoDigestAlgorithm.SHA256, data as BufferSource),
    };
  } catch {
    return null;
  }
}

export const webCryptoStatus: InstallResult = installWebCrypto(
  globalThis as Parameters<typeof installWebCrypto>[0],
  expoCryptoProvider(),
);
