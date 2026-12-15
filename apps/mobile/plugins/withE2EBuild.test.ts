/**
 * The emulator tests' APK allows plain http. That must never reach a build
 * anyone installs, and nothing about an ordinary build would show that it had.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExpoConfig } from 'expo/config';

const PLUGIN = './plugins/withE2EBuild';

async function configWith(flag: string | undefined): Promise<ExpoConfig> {
  vi.resetModules();
  vi.stubEnv('DODONE_E2E', flag);
  const { default: config } = await import('../app.config');
  return config({ config: {} } as never);
}

afterEach(() => vi.unstubAllEnvs());

describe('the emulator test build', () => {
  it('is off unless DODONE_E2E is 1', async () => {
    for (const flag of [undefined, '', '0', 'true']) {
      const config = await configWith(flag);
      expect(config.plugins).not.toContain(PLUGIN);
      expect(config.updates?.enabled).toBeUndefined();
    }
  });

  it('allows plain http and turns over-the-air updates off', async () => {
    const config = await configWith('1');
    expect(config.plugins).toContain(PLUGIN);
    expect(config.updates?.enabled).toBe(false);
  });

  it('is not turned on by any EAS profile', () => {
    const eas = readFileSync(resolve(__dirname, '../eas.json'), 'utf8');
    expect(eas).not.toContain('DODONE_E2E');
  });
});
