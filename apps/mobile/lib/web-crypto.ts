/**
 * The two Web Crypto calls Supabase auth needs, for a runtime that has none.
 *
 * auth-js decides how to protect a PKCE sign-in by looking at the global
 * `crypto` object (`generatePKCEChallenge` and `generatePKCEVerifier` in
 * `@supabase/auth-js/dist/module/lib/helpers.js`):
 *
 * - No `crypto.subtle`: it sends the verifier itself as the challenge, method
 *   "plain", and logs "WebCrypto API is not supported".
 * - No `crypto` at all: it also builds the verifier from `Math.random`.
 *
 * React Native's Hermes runtime has neither, so both happened on mobile. This
 * module fills in `crypto.getRandomValues` and `crypto.subtle.digest` (SHA-256
 * only) from a provider, which in the app is `expo-crypto`. auth-js then sends
 * an S256 challenge and a verifier from a secure random source.
 *
 * It is pure so the node suite can test it. `web-crypto-polyfill.ts` is the
 * side-effect module that runs it with `expo-crypto`.
 *
 * The `subtle` object has `digest` and nothing else. auth-js's `getClaims()`
 * takes `'subtle' in crypto` to mean full Web Crypto and then calls
 * `importKey`, so on mobile it would throw for an asymmetric JWT instead of
 * falling back to `getUser()`. Nothing in the app calls `getClaims()`.
 */

/** Where the secure random bytes and the SHA-256 come from. */
export interface CryptoProvider {
  getRandomValues<T extends ArrayBufferView>(array: T): T;
  digestSha256(data: ArrayBufferView | ArrayBuffer): Promise<ArrayBuffer>;
}

export type InstallResult =
  /** The runtime already had both calls. Nothing was changed. */
  | 'existing'
  /** At least one call was added from the provider. */
  | 'installed'
  /** No provider (a build without the native module). Nothing was changed. */
  | 'unavailable';

type CryptoLike = {
  getRandomValues?: unknown;
  subtle?: { digest?: unknown } | undefined;
};

type CryptoHost = { crypto?: CryptoLike };

/** Reads the name out of either form Web Crypto accepts for an algorithm. */
export function algorithmName(algorithm: unknown): string | null {
  if (typeof algorithm === 'string') return algorithm;
  if (
    algorithm &&
    typeof algorithm === 'object' &&
    typeof (algorithm as { name?: unknown }).name === 'string'
  ) {
    return (algorithm as { name: string }).name;
  }
  return null;
}

/**
 * A `subtle.digest` that does SHA-256 and refuses everything else. Web Crypto
 * matches algorithm names case-insensitively, so this does too.
 */
export function makeDigest(provider: CryptoProvider) {
  return async function digest(
    algorithm: unknown,
    data: ArrayBufferView | ArrayBuffer,
  ): Promise<ArrayBuffer> {
    const name = algorithmName(algorithm);
    if (name?.toUpperCase() !== 'SHA-256') {
      throw new Error(`NotSupportedError: digest only supports SHA-256, not ${String(name)}`);
    }
    return provider.digestSha256(data);
  };
}

/**
 * Adds whatever of `crypto.getRandomValues` and `crypto.subtle.digest` the
 * host is missing. Never replaces a call the host already has.
 *
 * Both calls come from one provider or neither is added. Installing `subtle`
 * alone onto a host with no `crypto` would make auth-js call
 * `crypto.getRandomValues`, which would then not exist.
 */
export function installWebCrypto(
  host: CryptoHost,
  provider: CryptoProvider | null,
): InstallResult {
  const current = host.crypto;
  const hasRandom = typeof current?.getRandomValues === 'function';
  const hasDigest = typeof current?.subtle?.digest === 'function';
  if (hasRandom && hasDigest) return 'existing';
  if (!provider) return 'unavailable';

  const target: CryptoLike = current ?? {};
  if (!hasRandom) {
    target.getRandomValues = provider.getRandomValues.bind(provider);
  }
  if (!hasDigest) {
    target.subtle = { ...(target.subtle ?? {}), digest: makeDigest(provider) };
  }
  if (!current) host.crypto = target;
  return 'installed';
}
