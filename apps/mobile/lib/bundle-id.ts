/**
 * Which JS bundle is running, for a cache of something the bundle drew.
 *
 * An over-the-air update can change how the garden looks without changing the
 * garden, and a saved picture of the old look has to be drawn again.
 */
let cached: string | null = null;

export function bundleId(): string {
  if (cached !== null) return cached;
  // In development the code changes under a running app, so nothing drawn by an
  // earlier launch is trusted.
  if (__DEV__) return (cached = `dev-${Date.now()}`);
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { updateId } = require('expo-updates') as typeof import('expo-updates');
    cached = updateId ?? 'embedded';
  } catch {
    cached = 'embedded';
  }
  return cached;
}
