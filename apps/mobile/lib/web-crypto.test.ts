import { createHash, randomFillSync } from 'node:crypto';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { algorithmName, installWebCrypto, makeDigest, type CryptoProvider } from './web-crypto';

/** Node's own crypto, standing in for expo-crypto. */
function nodeProvider(): CryptoProvider & { calls: { random: number; digest: number } } {
  const calls = { random: 0, digest: 0 };
  return {
    calls,
    getRandomValues: (array) => {
      calls.random += 1;
      randomFillSync(array as unknown as Uint8Array);
      return array;
    },
    digestSha256: async (data) => {
      calls.digest += 1;
      const bytes =
        data instanceof ArrayBuffer
          ? new Uint8Array(data)
          : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      const out = createHash('sha256').update(bytes).digest();
      return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
    },
  };
}

describe('installWebCrypto', () => {
  it('adds both calls to a runtime with no crypto at all, as on Hermes', () => {
    const host: { crypto?: any } = {};
    expect(installWebCrypto(host, nodeProvider())).toBe('installed');
    expect(typeof host.crypto.getRandomValues).toBe('function');
    expect(typeof host.crypto.subtle.digest).toBe('function');
  });

  it('adds nothing without a provider, so an older build keeps using plain', () => {
    const host: { crypto?: any } = {};
    expect(installWebCrypto(host, null)).toBe('unavailable');
    expect(host.crypto).toBeUndefined();
  });

  it('adds only subtle when getRandomValues is already there', () => {
    const existing = vi.fn((a: Uint8Array) => a);
    const host: { crypto?: any } = { crypto: { getRandomValues: existing } };
    const provider = nodeProvider();
    expect(installWebCrypto(host, provider)).toBe('installed');
    expect(host.crypto.getRandomValues).toBe(existing);
    expect(typeof host.crypto.subtle.digest).toBe('function');
  });

  it('adds only getRandomValues when subtle.digest is already there', () => {
    const digest = vi.fn();
    const host: { crypto?: any } = { crypto: { subtle: { digest } } };
    expect(installWebCrypto(host, nodeProvider())).toBe('installed');
    expect(host.crypto.subtle.digest).toBe(digest);
    expect(typeof host.crypto.getRandomValues).toBe('function');
  });

  it('changes nothing when both calls are already there', () => {
    const crypto = { getRandomValues: vi.fn(), subtle: { digest: vi.fn() } };
    const host = { crypto };
    expect(installWebCrypto(host, nodeProvider())).toBe('existing');
    expect(host.crypto).toBe(crypto);
    expect(host.crypto.subtle).toBe(crypto.subtle);
  });

  it('routes getRandomValues to the provider and fills the array in place', () => {
    const host: { crypto?: any } = {};
    const provider = nodeProvider();
    installWebCrypto(host, provider);
    const array = new Uint32Array(56);
    expect(host.crypto.getRandomValues(array)).toBe(array);
    expect(provider.calls.random).toBe(1);
    expect(array.some((n) => n !== 0)).toBe(true);
  });
});

describe('makeDigest', () => {
  it('hashes SHA-256 through the provider', async () => {
    const digest = makeDigest(nodeProvider());
    const out = await digest('SHA-256', new TextEncoder().encode('abc'));
    expect(Buffer.from(out).toString('hex')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('accepts the algorithm as an object and in any case, as Web Crypto does', async () => {
    const digest = makeDigest(nodeProvider());
    await expect(digest({ name: 'sha-256' }, new Uint8Array())).resolves.toBeInstanceOf(ArrayBuffer);
  });

  it('refuses any other algorithm rather than hashing it as SHA-256', async () => {
    const provider = nodeProvider();
    const digest = makeDigest(provider);
    await expect(digest('SHA-1', new Uint8Array())).rejects.toThrow(/NotSupportedError/);
    await expect(digest({ name: 'SHA-512' }, new Uint8Array())).rejects.toThrow(/NotSupportedError/);
    expect(provider.calls.digest).toBe(0);
  });

  it('reads the algorithm name from a string or an object', () => {
    expect(algorithmName('SHA-256')).toBe('SHA-256');
    expect(algorithmName({ name: 'SHA-256' })).toBe('SHA-256');
    expect(algorithmName(undefined)).toBeNull();
    expect(algorithmName({})).toBeNull();
  });
});

/**
 * Runs the auth-js helpers that build the PKCE challenge against a global with
 * no Web Crypto, before and after the polyfill. This is what pins the fix to
 * the library: if a later auth-js decides between plain and S256 some other
 * way, this fails instead of the phone quietly going back to plain.
 */
describe('auth-js PKCE challenge', () => {
  // auth-js is a dependency of supabase-js, not of the app, so resolve it
  // from there. Its helpers module is not in the package's public exports.
  const requireFromSupabase = createRequire(
    createRequire(import.meta.url).resolve('@supabase/supabase-js'),
  );
  const helpers = requireFromSupabase('@supabase/auth-js/dist/main/lib/helpers') as {
    generatePKCEChallenge(verifier: string): Promise<string>;
    getCodeChallengeAndMethod(
      storage: unknown,
      storageKey: string,
    ): Promise<[string, 'plain' | 's256']>;
  };

  const memoryStorage = () => {
    const items = new Map<string, string>();
    return {
      getItem: async (k: string) => items.get(k) ?? null,
      setItem: async (k: string, v: string) => void items.set(k, v),
      removeItem: async (k: string) => void items.delete(k),
      items,
    };
  };

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('falls back to plain with no crypto global, which is the bug', async () => {
    vi.stubGlobal('crypto', undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const [, method] = await helpers.getCodeChallengeAndMethod(memoryStorage(), 'sb');
    expect(method).toBe('plain');
  });

  it('sends s256 once the polyfill has installed both calls', async () => {
    const host: { crypto?: any } = {};
    const provider = nodeProvider();
    installWebCrypto(host, provider);
    vi.stubGlobal('crypto', host.crypto);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const storage = memoryStorage();
    const [challenge, method] = await helpers.getCodeChallengeAndMethod(storage, 'sb');

    expect(method).toBe('s256');
    expect(warn).not.toHaveBeenCalled();
    // The verifier came from the provider, not from Math.random.
    expect(provider.calls.random).toBe(1);
    // auth-js stores the verifier JSON-encoded.
    const verifier = JSON.parse(storage.items.get('sb-code-verifier')!) as string;
    expect(verifier).toMatch(/^[0-9a-f]{112}$/);
    // And the challenge is BASE64URL(SHA256(verifier)), per RFC 7636.
    const expected = createHash('sha256').update(verifier).digest('base64url');
    expect(challenge).toBe(expected);
  });

  it('matches the RFC 7636 appendix B example', async () => {
    const host: { crypto?: any } = {};
    installWebCrypto(host, nodeProvider());
    vi.stubGlobal('crypto', host.crypto);
    const challenge = await helpers.generatePKCEChallenge(
      'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
    );
    expect(challenge).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });
});
