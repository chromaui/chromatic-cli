import * as Sentry from '@sentry/node';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GitTimeout, openRepository } from '../../git';
import { readStatsFile } from '../../tasks/readStatsFile';
import TestLogger from '../testLogger';
import { traceChangedFiles } from '.';
import { traceChangedFiles as traceChangedFilesV1 } from './v1';
import { traceChangedFiles as traceChangedFilesV2 } from './v2';
import { realProjectFiles } from './v2/projectFiles';

const { scopeSetTag, scopeSetContext } = vi.hoisted(() => ({
  scopeSetTag: vi.fn(),
  scopeSetContext: vi.fn(),
}));

vi.mock('@sentry/node', () => ({
  captureException: vi.fn(),
  withScope: vi.fn(async (callback) =>
    callback({ setTag: scopeSetTag, setContext: scopeSetContext })
  ),
}));

vi.mock('../../tasks/readStatsFile', () => ({
  readStatsFile: vi.fn(),
}));

vi.mock('./v1', () => ({
  traceChangedFiles: vi.fn(),
}));

vi.mock('./v2', () => ({
  traceChangedFiles: vi.fn(),
}));

const projectFiles = { kind: 'real-project-files', isFile: () => false };

vi.mock('./v2/projectFiles', () => ({
  realProjectFiles: vi.fn(),
}));

const stats = { modules: [] };
const v1Result = {
  status: 'traced' as const,
  onlyStoryFiles: { button: ['./src/Button.stories.tsx'] },
  turboSnap: {},
  untracedFiles: [],
};
const v1Traced = { ...v1Result, outcome: { mechanism: 'v1', bailed: false } };
const notUsed = { status: 'skipped', outcome: { mechanism: 'none' } };

function makeInput() {
  const log = new TestLogger();
  return {
    log,
    repository: openRepository({ log, timeout: GitTimeout.default() }),
    turboSnap: {},
    options: { untraced: ['**/*.md'] },
    env: {},
    git: { changedFiles: ['./src/Button.tsx'], rootPath: '/repo' },
    statsPath: '/repo/packages/ui/storybook-static/preview-stats.json',
    client: { runQuery: vi.fn() },
    buildId: 'head-build',
    sourceDir: '/repo/packages/ui/storybook-static',
    storybook: {
      projectRoot: '/repo/packages/ui',
      configDir: '/repo/packages/ui/.storybook',
      staticDirs: ['/repo/packages/ui/public'],
    },
  } as any;
}

beforeEach(() => {
  vi.mocked(realProjectFiles).mockReturnValue(projectFiles as any);
  vi.mocked(readStatsFile).mockResolvedValue(stats);
  vi.mocked(traceChangedFilesV2).mockResolvedValue({ status: 'fallback' });
  vi.mocked(traceChangedFilesV1).mockResolvedValue(v1Result);
});

describe('traceChangedFiles', () => {
  it('collects hashes but skips v1 when TurboSnap is unavailable', async () => {
    const input = { ...makeInput(), turboSnap: { unavailable: true } };

    await expect(traceChangedFiles(input)).resolves.toStrictEqual(notUsed);

    expect(readStatsFile).toHaveBeenCalledOnce();
    expect(traceChangedFilesV2).toHaveBeenCalledOnce();
    expect(traceChangedFilesV1).not.toHaveBeenCalled();
  });

  it('stays silent for a prebuilt Storybook when TurboSnap is not requested', async () => {
    const input = { ...makeInput(), turboSnap: undefined, statsPath: undefined };

    await expect(traceChangedFiles(input)).resolves.toStrictEqual(notUsed);

    expect(readStatsFile).not.toHaveBeenCalled();
    expect(traceChangedFilesV2).not.toHaveBeenCalled();
    expect(traceChangedFilesV1).not.toHaveBeenCalled();
  });

  it.each(['noAncestorBuild', 'rebuild', 'invalidChangedFiles', 'changedExternalFiles'])(
    'collects hashes for v2 even when v1 recorded the bail reason %s',
    async (bailReason) => {
      const input = { ...makeInput(), turboSnap: { [bailReason]: true } };

      await traceChangedFiles(input);

      expect(traceChangedFilesV2).toHaveBeenCalledOnce();
    }
  );

  it('does not collect hashes when sharing a Storybook, which announces no build', async () => {
    const input = { ...makeInput(), turboSnap: undefined, buildId: undefined };

    await expect(traceChangedFiles(input)).resolves.toStrictEqual(notUsed);

    expect(readStatsFile).not.toHaveBeenCalled();
    expect(traceChangedFilesV2).not.toHaveBeenCalled();
  });

  it('does not collect hashes when the off switch is set', async () => {
    const input = { ...makeInput(), env: { CHROMATIC_TURBOSNAP_DISABLE_HASHES: true } };

    await traceChangedFiles(input);

    expect(traceChangedFilesV2).not.toHaveBeenCalled();
    expect(traceChangedFilesV1).toHaveBeenCalledOnce();
  });

  it('does not read the stats file or collect hashes when onlyChanged is explicitly false', async () => {
    const input = { ...makeInput(), turboSnap: undefined, options: { onlyChanged: false } };

    await traceChangedFiles(input);

    expect(readStatsFile).not.toHaveBeenCalled();
    expect(traceChangedFilesV2).not.toHaveBeenCalled();
    expect(traceChangedFilesV1).not.toHaveBeenCalled();
  });

  it('returns skipped and only runs TurboSnap v2 when changed files are unknown', async () => {
    const input = { ...makeInput(), git: { changedFiles: undefined, rootPath: '/repo' } };

    // gitInfo already bailed out of v1, so v1 decides the build with a full one.
    await expect(traceChangedFiles(input)).resolves.toStrictEqual({
      status: 'skipped',
      outcome: { mechanism: 'v1', bailed: true },
    });

    expect(readStatsFile).toHaveBeenCalled();
    expect(traceChangedFilesV2).toHaveBeenCalled();
    expect(traceChangedFilesV1).not.toHaveBeenCalled();
  });

  // An empty list means nothing changed, so v1 must run and trace zero story files. Skipping here
  // would leave `onlyStoryFiles` unset and capture every story instead of copying them all.
  it('runs TurboSnap v1 when the changed files list is empty', async () => {
    const input = { ...makeInput(), git: { changedFiles: [], rootPath: '/repo' } };

    await expect(traceChangedFiles(input)).resolves.toStrictEqual(v1Traced);

    expect(traceChangedFilesV2).toHaveBeenCalled();
    expect(traceChangedFilesV1).toHaveBeenCalledOnce();
  });

  it('throws if the stats file is not found and the user asked for TurboSnap', async () => {
    const input = { ...makeInput(), statsPath: undefined };

    await expect(traceChangedFiles(input)).rejects.toThrow('TurboSnap requires a stats file');

    expect(readStatsFile).not.toHaveBeenCalled();
    expect(traceChangedFilesV2).not.toHaveBeenCalled();
    expect(traceChangedFilesV1).not.toHaveBeenCalled();
  });

  // Without v1 tracing the stats only feed hash collection, which must not fail the build.
  it.each([
    [
      'changed files are unknown',
      { git: { changedFiles: undefined, rootPath: '/repo' } },
      { mechanism: 'v1', bailed: true },
    ],
    ['the user did not ask for TurboSnap', { turboSnap: undefined }, { mechanism: 'none' }],
  ])(
    'skips an unreadable stats file when v1 does not trace (%s)',
    async (_, overrides, outcome) => {
      const input = { ...makeInput(), ...overrides };
      vi.mocked(readStatsFile).mockRejectedValue(new Error('stats file is unreadable'));

      await expect(traceChangedFiles(input)).resolves.toStrictEqual({ status: 'skipped', outcome });

      expect(traceChangedFilesV2).not.toHaveBeenCalled();
      expect(traceChangedFilesV1).not.toHaveBeenCalled();
    }
  );

  it('keeps an unreadable stats file terminal when v1 traces', async () => {
    const input = makeInput();
    const error = new Error('stats file is unreadable');
    vi.mocked(readStatsFile).mockRejectedValue(error);

    await expect(traceChangedFiles(input)).rejects.toBe(error);

    expect(readStatsFile).toHaveBeenCalledOnce();
    expect(traceChangedFilesV2).not.toHaveBeenCalled();
    expect(traceChangedFilesV1).not.toHaveBeenCalled();
  });

  it('reads the stats once and gives the same graph and Storybook paths to both generations', async () => {
    const input = makeInput();

    await traceChangedFiles(input);

    expect(readStatsFile).toHaveBeenCalledOnce();
    expect(readStatsFile).toHaveBeenCalledWith(input.statsPath);
    // The adapter runs git, so it needs the repository, which carries the git timeout, not just the log.
    expect(realProjectFiles).toHaveBeenCalledWith({ log: input.log, repository: input.repository });
    expect(traceChangedFilesV2).toHaveBeenCalledWith({
      log: input.log,
      failureLogLevel: 'error',
      onlyChanged: true,
      graphqlClient: input.client,
      buildId: 'head-build',
      stats,
      manifestPath: '/repo/packages/ui/storybook-static/.chromatic/turbosnap-manifest.json',
      projectRoot: input.storybook.projectRoot,
      gitRoot: '/repo',
      untraced: ['**/*.md'],
      configDir: input.storybook.configDir,
      staticDirs: input.storybook.staticDirs,
      externals: [],
      projectFiles,
    });
    expect(traceChangedFilesV1).toHaveBeenCalledWith(input, stats, input.statsPath);
  });

  it('gives v2 the E2E package and indexed stories of a Vitest build, whose Storybook ships inside it', async () => {
    const input = { ...makeInput(), options: { vitest: true } };
    const indexPath = '/repo/packages/ui/storybook-static/index.json';
    vi.mocked(realProjectFiles).mockReturnValue({
      ...projectFiles,
      isFile: (absolutePath: string) => absolutePath === indexPath,
      readFile: () =>
        JSON.stringify({ entries: { 'a--b': { importPath: './.vitest/a.stories.json' } } }),
    } as any);

    await traceChangedFiles(input);

    expect(traceChangedFilesV2).toHaveBeenCalledWith(
      expect.objectContaining({
        e2ePackage: '@chromatic-com/vitest',
        indexedStoryFiles: ['./.vitest/a.stories.json'],
      })
    );
  });

  it.each(['playwright', 'cypress'])(
    'does not collect hashes for a %s build, which reports no module graph',
    async (flag) => {
      const input = { ...makeInput(), options: { [flag]: true } };

      await traceChangedFiles(input);

      expect(traceChangedFilesV2).not.toHaveBeenCalled();
      expect(traceChangedFilesV1).toHaveBeenCalledOnce();
    }
  );

  it('gives v2 the --externals globs so it can hash the files they name', async () => {
    const input = { ...makeInput(), options: { externals: ['tailwind.config.js'] } };

    await traceChangedFiles(input);

    expect(traceChangedFilesV2).toHaveBeenCalledWith(
      expect.objectContaining({ externals: ['tailwind.config.js'] })
    );
  });

  // The Index ignores the 1.0 result when it applies 2.0, so 1.0's output would contradict what
  // gets captured. The result itself is still returned so it is sent with the build.
  it('traces quietly with v1 and returns the v2 decision when the Index applies v2', async () => {
    const input = makeInput();
    const hashBased = { bailed: true, bailReason: 'NO_ANCESTORS' };
    vi.mocked(traceChangedFilesV2).mockResolvedValue({ status: 'fallback', hashBased });
    vi.mocked(traceChangedFilesV1).mockImplementation(async (v1Context) => {
      v1Context.log.warn('TurboSnap disabled due to file change');
      v1Context.log.info('Found affected story files');
      return v1Result;
    });
    const onTraceWithV1 = vi.fn();

    await expect(traceChangedFiles(input, { onTraceWithV1 })).resolves.toStrictEqual({
      ...v1Result,
      outcome: { mechanism: 'v2', ...hashBased },
    });

    expect(onTraceWithV1).not.toHaveBeenCalled();
    expect(input.log.warn).not.toHaveBeenCalled();
    expect(input.log.info).not.toHaveBeenCalled();
    expect(input.log.debug).toHaveBeenCalledWith('TurboSnap disabled due to file change');
  });

  it('skips v1 when the user disabled it and the Index applies v2', async () => {
    const input = { ...makeInput(), env: { CHROMATIC_TURBOSNAP_DISABLE_V1: true } };
    const hashBased = { bailed: false };
    vi.mocked(traceChangedFilesV2).mockResolvedValue({ status: 'fallback', hashBased });

    await expect(traceChangedFiles(input)).resolves.toStrictEqual({
      status: 'skipped',
      outcome: { mechanism: 'v2', bailed: false },
    });

    expect(traceChangedFilesV1).not.toHaveBeenCalled();
    expect(input.log.debug).toHaveBeenCalledWith(expect.stringContaining('skipping TurboSnap 1.0'));
  });

  // Without v2 the Index decides the build with v1's result, so the off switch must not apply.
  it('still traces with v1 when the user disabled it but the Index does not apply v2', async () => {
    const input = { ...makeInput(), env: { CHROMATIC_TURBOSNAP_DISABLE_V1: true } };

    await expect(traceChangedFiles(input)).resolves.toStrictEqual(v1Traced);

    expect(input.log.debug).toHaveBeenCalledWith(
      expect.stringContaining('did not apply TurboSnap 2.0')
    );
  });

  it('runs v2 before v1 and returns only the v1 result', async () => {
    const input = makeInput();

    await expect(traceChangedFiles(input)).resolves.toStrictEqual(v1Traced);

    expect(vi.mocked(traceChangedFilesV2).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(traceChangedFilesV1).mock.invocationCallOrder[0]
    );
  });

  it('reports a v1 bail as a full build decided by v1', async () => {
    const turboSnap = { bailReason: { changedPackageFiles: ['package.json'] } };
    vi.mocked(traceChangedFilesV1).mockResolvedValue({ status: 'bailed', turboSnap });

    await expect(traceChangedFiles(makeInput())).resolves.toStrictEqual({
      status: 'bailed',
      turboSnap,
      outcome: { mechanism: 'v1', bailed: true },
    });
  });

  // An error that escaped v2's own handling takes the same level as one it handled, so a user who
  // never asked for TurboSnap is not shown a failure of an optimisation they never heard of.
  it.each([
    ['error', {}],
    ['debug', undefined],
  ])(
    'reports an unexpected v2 rejection at %s and still returns the v1 result',
    async (level, turboSnap) => {
      const input = { ...makeInput(), turboSnap };
      const error = new Error('v2 escaped its own error handling');
      vi.mocked(traceChangedFilesV2).mockRejectedValue(error);

      await expect(traceChangedFiles(input)).resolves.toEqual(turboSnap ? v1Traced : notUsed);

      expect(input.log[level]).toHaveBeenCalledWith(expect.any(String), error);
      expect(Sentry.captureException).toHaveBeenCalledWith(error);
    }
  );

  it('does not report an exception when v2 succeeds', async () => {
    await traceChangedFiles(makeInput());

    expect(traceChangedFilesV2).toHaveBeenCalledOnce();
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it('tags the v2 run so its Sentry events can be isolated', async () => {
    await traceChangedFiles(makeInput());

    expect(Sentry.withScope).toHaveBeenCalledOnce();
    expect(scopeSetTag).toHaveBeenCalledWith('turbosnap', 'v2');
  });

  // A v2 failure report has to say where the run looked for Storybook and whether the build was
  // prebuilt, or we're flying blind trying to fix the bug.
  it.each([
    ['/repo/packages/ui/storybook-static', 'true'],
    [undefined, 'false'],
  ])('records where the run looked when storybookBuildDir is %s', async (buildDirectory, tag) => {
    const input = makeInput();
    input.options.storybookBuildDir = buildDirectory;

    await traceChangedFiles(input);

    expect(scopeSetTag).toHaveBeenCalledWith('storybook_build_dir', tag);
    expect(scopeSetContext).toHaveBeenCalledWith('turbosnap_v2', {
      cwd: process.cwd(),
      projectRoot: '/repo/packages/ui',
      configDir: '/repo/packages/ui/.storybook',
      storybookBuildDir: buildDirectory,
    });
  });

  // The user sees a failure of the feature they asked for; they never see a failure of an
  // optimisation for a build they have not heard of.
  // The Index applies TurboSnap only when it's on, asked for or by default.
  it.each([
    ['error', {}, 'true', true, 'false'],
    ['debug', { byDefault: true }, 'false', true, 'true'],
    ['debug', undefined, 'false', false, 'false'],
  ])(
    'gives v2 the %s log level and onlyChanged, and tags the run, when turboSnap is %o',
    async (failureLogLevel, turboSnap, tag, onlyChanged, byDefaultTag) => {
      const input = { ...makeInput(), turboSnap };

      await traceChangedFiles(input);

      expect(traceChangedFilesV2).toHaveBeenCalledWith(
        expect.objectContaining({ failureLogLevel, onlyChanged })
      );
      expect(scopeSetTag).toHaveBeenCalledWith('turbosnap_requested', tag);
      expect(scopeSetTag).toHaveBeenCalledWith('turbosnap_by_default', byDefaultTag);
    }
  );

  describe('when --untraced matches a Storybook config file', () => {
    let rootPath: string;
    let configDirectory: string;
    beforeEach(async () => {
      rootPath = await mkdtemp(path.join(tmpdir(), 'chromatic-untraced-config-'));
      configDirectory = path.join(rootPath, 'packages/ui/config/sb');
      await mkdir(configDirectory, { recursive: true });
      for (const fileName of [
        'main.ts',
        'preview.tsx',
        'preview-head.html',
        'preview-body.html',
        'manager.ts',
        'manager-head.html',
        'mocks.json',
      ]) {
        await writeFile(path.join(configDirectory, fileName), '');
      }
    });
    afterEach(async () => {
      await rm(rootPath, { recursive: true, force: true });
    });

    const contextWith = (
      untraced: string[],
      turboSnap?: object,
      storybookConfigDirectory = configDirectory
    ) => {
      const context = makeInput();
      return {
        ...context,
        turboSnap,
        options: { untraced },
        git: { changedFiles: [], rootPath },
        storybook: { ...context.storybook, configDir: storybookConfigDirectory },
      };
    };

    it('warns once that it can miss changes to them, even when nothing changed', async () => {
      const input = contextWith(['packages/ui/config/sb/**'], {});

      await traceChangedFiles(input);

      expect(input.log.warn).toHaveBeenCalledOnce();
      const [message] = vi.mocked(input.log.warn).mock.calls[0];
      expect(message).toContain('TurboSnap can miss changes to untraced Storybook config files');
      expect(message).toContain('packages/ui/config/sb/main.ts');
      expect(message).toContain('packages/ui/config/sb/preview.tsx');
      expect(message).toContain('packages/ui/config/sb/preview-head.html');
      expect(message).toContain('packages/ui/config/sb/preview-body.html');
      expect(message).toContain('packages/ui/config/sb/**');
      expect(message).not.toContain('manager.ts');
      expect(message).not.toContain('manager-head.html');
    });

    it('matches the real path of a symlinked config directory, as TurboSnap 2.0 does', async () => {
      const linkedDirectory = path.join(rootPath, 'packages/ui/.storybook');
      await symlink(configDirectory, linkedDirectory);
      const input = contextWith(['packages/ui/config/sb/preview.*'], {}, linkedDirectory);

      await traceChangedFiles(input);

      expect(input.log.warn).toHaveBeenCalledOnce();
      expect(vi.mocked(input.log.warn).mock.calls[0][0]).toContain(
        'packages/ui/config/sb/preview.tsx'
      );
    });

    it('stays quiet when the globs match only files off the allowlist', async () => {
      const input = contextWith(['packages/ui/config/sb/*.json', '**/manager.ts'], {});

      await traceChangedFiles(input);

      expect(input.log.warn).not.toHaveBeenCalled();
      expect(input.log.debug).not.toHaveBeenCalledWith(expect.stringContaining('--untraced'));
    });

    it('only logs it at debug level when TurboSnap was not requested', async () => {
      const input = contextWith(['**/preview.*']);

      await traceChangedFiles(input);

      expect(input.log.warn).not.toHaveBeenCalled();
      const debugWarnings = vi
        .mocked(input.log.debug)
        .mock.calls.filter(([message]) => String(message).includes('preview.tsx'));
      expect(debugWarnings).toHaveLength(1);
    });
  });

  // builder-vite before 10.6.8 drops Vite's `\0` modules from the stats, which makes v2 bail on a
  // configuration mismatch. The installs are pnpm-shaped: builder-vite resolves only from the
  // framework's own directory, not from the config directory.
  describe('when v2 bails on a changed configuration', () => {
    let rootPath: string;
    let configDirectory: string;
    const viteStats = {
      modules: [{ id: 1, name: '/virtual:/@storybook/builder-vite/storybook-stories.js' }],
    };
    const webpackStats = { modules: [{ id: 1, name: './storybook-stories.js' }] };

    beforeEach(async () => {
      rootPath = await mkdtemp(path.join(tmpdir(), 'chromatic-vite-builder-'));
      configDirectory = path.join(rootPath, 'packages/ui/.storybook');
      await mkdir(configDirectory, { recursive: true });
    });
    afterEach(async () => {
      await rm(rootPath, { recursive: true, force: true });
    });

    async function installFramework(builderVersion: string) {
      const store = path.join(rootPath, 'node_modules/.pnpm/react-vite/node_modules/@storybook');
      for (const [name, version] of [
        ['react-vite', '10.6.9'],
        ['builder-vite', builderVersion],
      ]) {
        await mkdir(path.join(store, name), { recursive: true });
        await writeFile(
          path.join(store, name, 'package.json'),
          JSON.stringify({ name: `@storybook/${name}`, version })
        );
      }
      const link = path.join(rootPath, 'packages/ui/node_modules/@storybook/react-vite');
      await mkdir(path.dirname(link), { recursive: true });
      await symlink(path.join(store, 'react-vite'), link, 'dir');
    }

    async function bail(
      stats: object,
      bailReason = 'NO_ANCESTOR_CONFIGURATION_MATCH',
      {
        builder = '@storybook/react-vite',
        sourceDirectory = path.join(rootPath, 'storybook-static'),
        turboSnap = {},
      } = {}
    ) {
      vi.mocked(readStatsFile).mockResolvedValue(stats as any);
      vi.mocked(traceChangedFilesV2).mockResolvedValue({
        status: 'fallback',
        hashBased: { bailed: true, bailReason },
      });
      const input = makeInput();
      const result = await traceChangedFiles({
        ...input,
        turboSnap,
        options: {},
        sourceDir: sourceDirectory,
        storybook: { ...input.storybook, configDir: configDirectory, builder: { name: builder } },
      });
      return result.outcome;
    }

    it.each([
      ['9.1.21', '9.1.21'],
      ['10.6.7', '10.6.7'],
      ['10.6.8', undefined],
      ['10.6.7-beta.0', undefined],
      ['11.0.0-alpha.8', undefined],
      ['11.0.3', undefined],
    ])('names builder-vite %s as outdated: %s', async (builderVersion, outdated) => {
      await installFramework(builderVersion);

      expect(await bail(viteStats)).toStrictEqual({
        mechanism: 'v2',
        bailed: true,
        bailReason: 'NO_ANCESTOR_CONFIGURATION_MATCH',
        ...(outdated && { outdatedViteBuilder: outdated }),
      });
    });

    // From v19, TurboSnap is on by default, and those builds are where most users meet this bail.
    it('names it when TurboSnap is on by default', async () => {
      await installFramework('10.6.7');

      const outcome = await bail(viteStats, undefined, { turboSnap: { byDefault: true } });

      expect(outcome).toHaveProperty('outdatedViteBuilder', '10.6.7');
    });

    it('names no builder when the stats are not from builder-vite', async () => {
      await installFramework('10.6.7');

      expect(await bail(webpackStats)).not.toHaveProperty('outdatedViteBuilder');
    });

    it('names no builder for a bail the old builder cannot cause', async () => {
      await installFramework('10.6.7');

      expect(await bail(viteStats, 'NO_ANCESTORS')).not.toHaveProperty('outdatedViteBuilder');
    });

    // A prebuilt Storybook's project.json names the builder in place of the framework, and a newer
    // builder-vite hoisted elsewhere in the repository must not stand in for the framework's own.
    it("names the framework's builder-vite for a prebuilt Storybook", async () => {
      await installFramework('10.6.7');
      const hoisted = path.join(rootPath, 'node_modules/@storybook/builder-vite');
      await mkdir(hoisted, { recursive: true });
      await writeFile(
        path.join(hoisted, 'package.json'),
        JSON.stringify({ name: '@storybook/builder-vite', version: '10.6.9' })
      );
      const sourceDirectory = path.join(rootPath, 'packages/ui/storybook-static');
      await mkdir(sourceDirectory, { recursive: true });
      await writeFile(
        path.join(sourceDirectory, 'project.json'),
        JSON.stringify({
          builder: '@storybook/builder-vite',
          framework: { name: '@storybook/react-vite' },
        })
      );

      const outcome = await bail(viteStats, undefined, {
        builder: '@storybook/builder-vite',
        sourceDirectory,
      });

      expect(outcome).toHaveProperty('outdatedViteBuilder', '10.6.7');
    });
  });
});
