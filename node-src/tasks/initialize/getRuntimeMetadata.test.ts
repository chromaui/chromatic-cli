import { getCliCommand as getCliCommandDefault } from '@antfu/ni';
import TestLogger from '@cli/testLogger';
import { execa as execaDefault } from 'execa';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getRuntimeMetadata } from './getRuntimeMetadata';

vi.mock('@antfu/ni');
vi.mock('execa', async (importOriginal) => {
  const actual = await importOriginal<typeof import('execa')>();
  return {
    ...actual,
    execa: vi.fn(() => Promise.resolve()),
  };
});

const execa = vi.mocked(execaDefault);
const getCliCommand = vi.mocked(getCliCommandDefault);
const log = new TestLogger();

beforeEach(() => {
  vi.clearAllMocks();
});

describe('getRuntimeMetadata', () => {
  beforeEach(() => {
    execa.mockReturnValue(Promise.resolve({ stdout: '1.2.3' }) as any);
  });

  it.each(['npm', 'yarn', 'pnpm'])('supports %s', async (packageManager) => {
    getCliCommand.mockReturnValue(Promise.resolve({ command: packageManager, args: [] }));

    const result = await getRuntimeMetadata({ log });

    expect(result).toEqual({
      nodePlatform: expect.stringMatching(/darwin|linux|win32/),
      nodeVersion: process.versions.node,
      packageManager,
      packageManagerVersion: '1.2.3',
    });
  });
});
