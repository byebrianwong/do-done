/**
 * A do-nothing FinalizationRegistry for Hermes, which doesn't have one.
 *
 * Newer three.js releases create one in WebGLRenderer to free GPU objects
 * when their JS wrappers are garbage-collected, and throws "Property
 * 'FinalizationRegistry' doesn't exist" without it. Nothing is lost by
 * skipping that: the garden disposes its geometry, materials and renderer
 * itself (`GardenView.dispose`), which is what a registry would only have
 * done eventually. The pinned three.js (0.166) doesn't need it; it is here so
 * an upgrade can't blank the garden on Hermes.
 */
export function ensureFinalizationRegistry(): void {
  const g = globalThis as { FinalizationRegistry?: unknown };
  if (typeof g.FinalizationRegistry !== 'undefined') return;
  g.FinalizationRegistry = class FinalizationRegistry {
    register(): void {}
    unregister(): boolean {
      return false;
    }
  };
}
