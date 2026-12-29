import { describe, expect, it, vi } from 'vitest';

describe('CHROMATIC_NOTIFY_SERVICE_URL', () => {
  it('returns production url by default', async () => {
    const { default: getEnvironment } = await import('./getEnvironment');
    expect(getEnvironment().CHROMATIC_NOTIFY_SERVICE_URL).toBe('wss://notify.chromatic.com');
  });

  it.each([
    [
      'returns dev url if index url is dev',
      'CHROMATIC_INDEX_URL',
      'https://index.dev-chromatic.com',
      'wss://notify.dev-chromatic.com',
    ],
    [
      'returns staging url if index url is staging',
      'CHROMATIC_INDEX_URL',
      'https://index.staging-chromatic.com',
      'wss://notify.staging-chromatic.com',
    ],
    [
      'returns the configured CHROMATIC_NOTIFY_SERVICE_URL if it is set',
      'CHROMATIC_NOTIFY_SERVICE_URL',
      'wss://notify.other-chromatic.com',
      'wss://notify.other-chromatic.com',
    ],
  ])('%s', async (_, variable, value, expected) => {
    vi.stubEnv(variable, value);
    vi.resetModules();

    const { default: getEnvironment } = await import('./getEnvironment');
    expect(getEnvironment().CHROMATIC_NOTIFY_SERVICE_URL).toBe(expected);
  });
});

describe('CHROMATIC_TURBOSNAP_DISABLE_HASHES', () => {
  it('is off when the variable is not set', async () => {
    const { default: getEnvironment } = await import('./getEnvironment');
    expect(getEnvironment().CHROMATIC_TURBOSNAP_DISABLE_HASHES).toBe(false);
  });

  it.each([
    ['is off when the variable is set to an empty string', '', false],
    ['is on when the variable is set to true', 'true', true],
  ])('%s', async (_, value, expected) => {
    vi.stubEnv('CHROMATIC_TURBOSNAP_DISABLE_HASHES', value);
    vi.resetModules();

    const { default: getEnvironment } = await import('./getEnvironment');
    expect(getEnvironment().CHROMATIC_TURBOSNAP_DISABLE_HASHES).toBe(expected);
  });

  it.each(['1', 'false'])('is off when the variable is set to %s', async (value) => {
    vi.stubEnv('CHROMATIC_TURBOSNAP_DISABLE_HASHES', value);
    vi.resetModules();

    const { default: getEnvironment } = await import('./getEnvironment');
    expect(getEnvironment().CHROMATIC_TURBOSNAP_DISABLE_HASHES).toBe(false);
  });
});
