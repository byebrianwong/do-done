import { describe, expect, it } from 'vitest';
import { ensureFinalizationRegistry } from './finalization-registry-shim';

describe('ensureFinalizationRegistry', () => {
  it('leaves a real one alone', () => {
    const real = globalThis.FinalizationRegistry;
    ensureFinalizationRegistry();
    expect(globalThis.FinalizationRegistry).toBe(real);
  });

  it('adds a stand-in that accepts register and unregister where there is none', () => {
    const g = globalThis as { FinalizationRegistry?: unknown };
    const real = g.FinalizationRegistry;
    delete g.FinalizationRegistry;
    try {
      ensureFinalizationRegistry();
      const Ctor = g.FinalizationRegistry as new (cb: () => void) => { register(o: object, v: unknown): void; unregister(t: object): boolean };
      const r = new Ctor(() => {});
      expect(() => r.register({}, 1)).not.toThrow();
      expect(r.unregister({})).toBe(false);
    } finally {
      g.FinalizationRegistry = real;
    }
  });
});
