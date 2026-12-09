import { getCliCommand as getCliCommandDefault } from '@antfu/ni';
import { parseCommandString } from 'execa';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import TestLogger from '../../lib/testLogger';
import { patchModulePath } from '../../lib/testUtilities';
import { setBuildCommand } from './setBuildCommand';

// Only detection is mocked, so the real parsers build the commands from the detected package manager.
vi.mock(import('@antfu/ni'), async (importOriginal) => ({
  ...(await importOriginal()),
  getCliCommand: vi.fn(),
}));

const getCliCommand = vi.mocked(getCliCommandDefault);

const baseDeps = { options: {}, log: new TestLogger(), env: {} } as any;
const baseInput = { flags: {} } as any;

beforeEach(() => {
  getCliCommand.mockClear();
});

describe('setBuildCommand', () => {
  it('returns the build command', async () => {
    getCliCommand.mockReturnValue(
      Promise.resolve({ command: 'npm', args: ['run', 'build:storybook'] })
    );

    const result = await setBuildCommand(
      { ...baseDeps, options: { buildScriptName: 'build:storybook' } },
      {
        ...baseInput,
        sourceDir: './source-dir/',
        storybook: { version: '6.2.0' },
        turboSnap: {},
      }
    );

    expect(getCliCommand).toHaveBeenCalledWith(
      expect.anything(),
      ['build:storybook', '--output-dir=./source-dir/', '--webpack-stats-json=./source-dir/'],
      { programmatic: true }
    );
    expect(result).toEqual('npm run build:storybook');
  });

  it('supports yarn', async () => {
    getCliCommand.mockReturnValue(
      Promise.resolve({ command: 'yarn', args: ['run', 'build:storybook'] })
    );

    const result = await setBuildCommand(
      { ...baseDeps, options: { buildScriptName: 'build:storybook' } },
      {
        ...baseInput,
        sourceDir: './source-dir/',
        storybook: { version: '6.2.0' },
        turboSnap: {},
      }
    );

    expect(getCliCommand).toHaveBeenCalledWith(
      expect.anything(),
      ['build:storybook', '--output-dir=./source-dir/', '--webpack-stats-json=./source-dir/'],
      { programmatic: true }
    );
    expect(result).toEqual('yarn run build:storybook');
  });

  it('supports pnpm', async () => {
    getCliCommand.mockReturnValue(
      Promise.resolve({ command: 'pnpm', args: ['run', 'build:storybook'] })
    );

    const result = await setBuildCommand(
      { ...baseDeps, options: { buildScriptName: 'build:storybook' } },
      {
        ...baseInput,
        sourceDir: './source-dir/',
        storybook: { version: '6.2.0' },
        turboSnap: {},
      }
    );

    expect(getCliCommand).toHaveBeenCalledWith(
      expect.anything(),
      ['build:storybook', '--output-dir=./source-dir/', '--webpack-stats-json=./source-dir/'],
      { programmatic: true }
    );
    expect(result).toEqual('pnpm run build:storybook');
  });

  it('emits the stats file when TurboSnap is enabled', async () => {
    getCliCommand.mockReturnValue(
      Promise.resolve({ command: 'npm', args: ['run', 'build:storybook'] })
    );

    const result = await setBuildCommand(
      { ...baseDeps, options: { buildScriptName: 'build:storybook' } },
      { ...baseInput, sourceDir: './source-dir/', turboSnap: {} }
    );

    expect(getCliCommand).toHaveBeenCalledWith(
      expect.anything(),
      ['build:storybook', '--output-dir=./source-dir/', '--webpack-stats-json=./source-dir/'],
      { programmatic: true }
    );
    expect(result).toEqual('npm run build:storybook');
  });

  it('emits the stats file when TurboSnap bailed on a rebuild', async () => {
    getCliCommand.mockReturnValue(
      Promise.resolve({ command: 'npm', args: ['run', 'build:storybook'] })
    );

    const result = await setBuildCommand(
      { ...baseDeps, options: { buildScriptName: 'build:storybook' } },
      { ...baseInput, sourceDir: './source-dir/', turboSnap: { status: 'bailed' } }
    );

    expect(getCliCommand).toHaveBeenCalledWith(
      expect.anything(),
      ['build:storybook', '--output-dir=./source-dir/', '--webpack-stats-json=./source-dir/'],
      { programmatic: true }
    );
    expect(result).toEqual('npm run build:storybook');
  });

  it('emits the stats file even when TurboSnap is unavailable', async () => {
    getCliCommand.mockReturnValue(
      Promise.resolve({ command: 'npm', args: ['run', 'build:storybook'] })
    );

    const result = await setBuildCommand(
      { ...baseDeps, options: { buildScriptName: 'build:storybook' } },
      { ...baseInput, sourceDir: './source-dir/', turboSnap: { unavailable: true } }
    );

    expect(getCliCommand).toHaveBeenCalledWith(
      expect.anything(),
      ['build:storybook', '--output-dir=./source-dir/', '--webpack-stats-json=./source-dir/'],
      { programmatic: true }
    );
    expect(result).toEqual('npm run build:storybook');
  });

  it('uses --build-command, if set', async () => {
    getCliCommand.mockReturnValue(
      Promise.resolve({ command: 'npm', args: ['run', 'build:storybook'] })
    );

    const result = await setBuildCommand(
      { ...baseDeps, options: { buildCommand: 'nx run my-app:build-storybook' } },
      {
        ...baseInput,
        sourceDir: './source-dir/',
        storybook: { version: '6.2.0' },
        turboSnap: {},
      }
    );

    expect(getCliCommand).not.toHaveBeenCalled();
    expect(result).toEqual('nx run my-app:build-storybook --webpack-stats-json=./source-dir/');
  });

  it('emits the stats file for --build-command when TurboSnap is on by default', async () => {
    const result = await setBuildCommand(
      { ...baseDeps, options: { buildCommand: 'make build-storybook' } },
      {
        ...baseInput,
        sourceDir: './source-dir/',
        storybook: { version: '8.5.0' },
        turboSnap: { byDefault: true },
      }
    );

    expect(result).toEqual('make build-storybook --stats-json=./source-dir/');
  });

  it('warns if --only-changes is not supported', async () => {
    const log = new TestLogger();
    await setBuildCommand(
      { ...baseDeps, options: { buildScriptName: 'build:storybook' }, log },
      {
        ...baseInput,
        sourceDir: './source-dir/',
        storybook: { version: '6.1.0' },
        turboSnap: {},
      }
    );
    expect(log.warn).toHaveBeenCalledWith(
      'Storybook version 6.2.0 or later is required to use the --only-changed flag'
    );
  });

  it.each([
    ['off', undefined],
    ['on by default', { byDefault: true }],
  ])(
    'stays silent when the Storybook version is unsupported and TurboSnap is %s',
    async (_, turboSnap) => {
      getCliCommand.mockReturnValue(
        Promise.resolve({ command: 'npm', args: ['run', 'build:storybook'] })
      );
      const log = new TestLogger();

      const result = await setBuildCommand(
        { ...baseDeps, options: { buildScriptName: 'build:storybook' }, log },
        { ...baseInput, sourceDir: './source-dir/', storybook: { version: '6.1.0' }, turboSnap }
      );

      expect(log.warn).not.toHaveBeenCalled();
      expect(getCliCommand).toHaveBeenCalledWith(
        expect.anything(),
        ['build:storybook', '--output-dir=./source-dir/'],
        { programmatic: true }
      );
      expect(result).toEqual('npm run build:storybook');
    }
  );

  it('emits the stats file for an E2E build that requested TurboSnap', async () => {
    const revertPatch = patchModulePath(
      '@chromatic-com/vitest/bin/build-archive-storybook',
      'path/to/@chromatic-com/vitest/bin/build-archive-storybook'
    );
    onTestFinished(revertPatch);

    const result = await setBuildCommand(
      {
        ...baseDeps,
        options: { vitest: true, buildScriptName: 'build:storybook', inAction: false },
      },
      { ...baseInput, sourceDir: './source-dir/', turboSnap: {} }
    );

    expect(result).toEqual(
      'node path/to/@chromatic-com/vitest/bin/build-archive-storybook --output-dir=./source-dir/ --webpack-stats-json=./source-dir/'
    );
  });

  it.each([
    ['linux', '/tmp/my  dir/', '/tmp/my  dir/'],
    [
      'win32',
      String.raw`C:\Users\Jane Doe\Temp\my  dir`,
      String.raw`C:\Users\Jane Doe\Temp\my  dir`,
    ],
    ['win32', 'C:\\Users\\Jane Doe\\Temp\\my  dir\\', String.raw`C:\Users\Jane Doe\Temp\my  dir/`],
  ])(
    'keeps a %s source directory with spaces as one argument when the command is run (%s)',
    async (platform, sourceDirectory, expectedDirectory) => {
      const revertPatch = patchModulePath(
        '@chromatic-com/vitest/bin/build-archive-storybook',
        'path/to/@chromatic-com/vitest/bin/build-archive-storybook'
      );
      onTestFinished(revertPatch);
      const originalPlatform = process.platform;
      Object.defineProperty(process, 'platform', { value: platform, configurable: true });
      onTestFinished(() => {
        Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true });
      });

      const result = await setBuildCommand(
        {
          ...baseDeps,
          options: { vitest: true, buildScriptName: 'build:storybook', inAction: false },
        },
        { ...baseInput, sourceDir: sourceDirectory, turboSnap: {} }
      );

      expect(parseCommandString(result as string)).toEqual([
        'node',
        'path/to/@chromatic-com/vitest/bin/build-archive-storybook',
        `--output-dir=${expectedDirectory}`,
        `--webpack-stats-json=${expectedDirectory}`,
      ]);
    }
  );

  it('does not emit the stats file when the off switch is set and TurboSnap was not requested', async () => {
    getCliCommand.mockReturnValue(
      Promise.resolve({ command: 'npm', args: ['run', 'build:storybook'] })
    );

    const result = await setBuildCommand(
      {
        ...baseDeps,
        options: { buildScriptName: 'build:storybook' },
        env: { CHROMATIC_TURBOSNAP_DISABLE_HASHES: true },
      },
      { ...baseInput, sourceDir: './source-dir/', storybook: { version: '6.2.0' } }
    );

    expect(getCliCommand).toHaveBeenCalledWith(
      expect.anything(),
      ['build:storybook', '--output-dir=./source-dir/'],
      { programmatic: true }
    );
    expect(result).toEqual('npm run build:storybook');
  });

  it('does not emit the stats file when onlyChanged is explicitly false', async () => {
    getCliCommand.mockReturnValue(
      Promise.resolve({ command: 'npm', args: ['run', 'build:storybook'] })
    );

    const result = await setBuildCommand(
      { ...baseDeps, options: { buildScriptName: 'build:storybook', onlyChanged: false } },
      { ...baseInput, sourceDir: './source-dir/', storybook: { version: '6.2.0' } }
    );

    expect(getCliCommand).toHaveBeenCalledWith(
      expect.anything(),
      ['build:storybook', '--output-dir=./source-dir/'],
      { programmatic: true }
    );
    expect(result).toEqual('npm run build:storybook');
  });

  it('does not emit the stats file for --build-command without a TurboSnap request', async () => {
    const result = await setBuildCommand(
      { ...baseDeps, options: { buildCommand: 'make build-storybook' } },
      { ...baseInput, sourceDir: './source-dir/', storybook: { version: '6.2.0' } }
    );

    expect(getCliCommand).not.toHaveBeenCalled();
    expect(result).toEqual('make build-storybook ');
  });

  it('emits the stats file when the off switch is set but TurboSnap was requested', async () => {
    getCliCommand.mockReturnValue(
      Promise.resolve({ command: 'npm', args: ['run', 'build:storybook'] })
    );

    const result = await setBuildCommand(
      {
        ...baseDeps,
        options: { buildScriptName: 'build:storybook' },
        env: { CHROMATIC_TURBOSNAP_DISABLE_HASHES: true },
      },
      { ...baseInput, sourceDir: './source-dir/', storybook: { version: '6.2.0' }, turboSnap: {} }
    );

    expect(getCliCommand).toHaveBeenCalledWith(
      expect.anything(),
      ['build:storybook', '--output-dir=./source-dir/', '--webpack-stats-json=./source-dir/'],
      { programmatic: true }
    );
    expect(result).toEqual('npm run build:storybook');
  });

  it('uses the correct flag for webpack stats for < 8.5.0', async () => {
    getCliCommand.mockReturnValue(
      Promise.resolve({ command: 'npm', args: ['run', 'build:storybook'] })
    );

    const result = await setBuildCommand(
      { ...baseDeps, options: { buildScriptName: 'build:storybook' } },
      {
        ...baseInput,
        sourceDir: './source-dir/',
        storybook: { version: '8.4.0' },
        turboSnap: {},
      }
    );

    expect(getCliCommand).toHaveBeenCalledWith(
      expect.anything(),
      ['build:storybook', '--output-dir=./source-dir/', '--webpack-stats-json=./source-dir/'],
      { programmatic: true }
    );
    expect(result).toEqual('npm run build:storybook');
  });

  it('uses the correct flag for webpack stats for >= 8.5.0', async () => {
    getCliCommand.mockReturnValue(
      Promise.resolve({ command: 'npm', args: ['run', 'build:storybook'] })
    );

    const result = await setBuildCommand(
      { ...baseDeps, options: { buildScriptName: 'build:storybook' } },
      {
        ...baseInput,
        sourceDir: './source-dir/',
        storybook: { version: '8.5.0' },
        turboSnap: {},
      }
    );

    expect(getCliCommand).toHaveBeenCalledWith(
      expect.anything(),
      ['build:storybook', '--output-dir=./source-dir/', '--stats-json=./source-dir/'],
      { programmatic: true }
    );
    expect(result).toEqual('npm run build:storybook');
  });

  it('uses the old flag when the storybook version is undetected', async () => {
    getCliCommand.mockReturnValue(
      Promise.resolve({ command: 'npm', args: ['run', 'build:storybook'] })
    );

    const result = await setBuildCommand(
      { ...baseDeps, options: { buildScriptName: 'build:storybook' } },
      { ...baseInput, sourceDir: './source-dir/', turboSnap: {} }
    );

    expect(getCliCommand).toHaveBeenCalledWith(
      expect.anything(),
      ['build:storybook', '--output-dir=./source-dir/', '--webpack-stats-json=./source-dir/'],
      { programmatic: true }
    );
    expect(result).toEqual('npm run build:storybook');
  });

  it.each(['playwright', 'cypress', 'vitest'])(
    'resolves to the E2E build command when using %s',
    async (e2ePackage) => {
      const revertPatch = patchModulePath(
        `@chromatic-com/${e2ePackage}/bin/build-archive-storybook`,
        `path/to/@chromatic-com/${e2ePackage}/bin/build-archive-storybook`
      );
      onTestFinished(revertPatch);

      const result = await setBuildCommand(
        {
          ...baseDeps,
          options: { [e2ePackage]: true, buildScriptName: 'build:storybook', inAction: false },
        },
        { ...baseInput, sourceDir: './source-dir/' }
      );

      expect(result).toEqual(
        `node path/to/@chromatic-com/${e2ePackage}/bin/build-archive-storybook --output-dir=./source-dir/`
      );
    }
  );

  it('forwards E2E build arguments through npm exec when running in the action', async () => {
    getCliCommand.mockImplementation(async (runner, args) => runner('npm', args));

    const result = await setBuildCommand(
      { ...baseDeps, options: { playwright: true, inAction: true } },
      { ...baseInput, sourceDir: './source-dir/' }
    );

    expect(result).toEqual('npm exec -- build-archive-storybook --output-dir=./source-dir/');
  });

  it.each([
    [
      'npm',
      { buildScriptName: 'build:storybook' },
      [
        'npm',
        'run',
        'build:storybook',
        '--',
        '--output-dir=/tmp/my dir/',
        '--webpack-stats-json=/tmp/my dir/',
      ],
    ],
    [
      'npm in the action',
      { playwright: true, inAction: true },
      [
        'npm',
        'exec',
        '--',
        'build-archive-storybook',
        '--output-dir=/tmp/my dir/',
        '--webpack-stats-json=/tmp/my dir/',
      ],
    ],
    // ni detects deno, but the CLI never supported it, so it runs as npm, as it did before.
    [
      'deno',
      { buildScriptName: 'build:storybook' },
      [
        'npm',
        'run',
        'build:storybook',
        '--',
        '--output-dir=/tmp/my dir/',
        '--webpack-stats-json=/tmp/my dir/',
      ],
    ],
  ])(
    'runs the build through the package manager detected as %s, keeping a source directory with spaces as one argument',
    async (agent, options, expected) => {
      getCliCommand.mockImplementation(async (runner, args, ctx) =>
        runner(agent.split(' ')[0] as 'npm' | 'deno', args, ctx)
      );

      const result = await setBuildCommand(
        { ...baseDeps, options },
        { ...baseInput, sourceDir: '/tmp/my dir/', turboSnap: {} }
      );

      expect(parseCommandString(result as string)).toEqual(expected);
    }
  );
});
