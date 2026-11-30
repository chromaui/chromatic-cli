import * as Sentry from '@sentry/node';
import { describe, expect, it, vi } from 'vitest';

import { NoTrackedFilesError } from '../../../git/untrackedPaths';
import GraphQLClient from '../../../io/graphqlClient';
import { Stats } from '../../../types';
import TestLogger from '../../testLogger';
import { traceChangedFiles } from './index';
import { ProjectFiles } from './projectFiles';
import { InMemoryDisk, inMemoryProjectFiles } from './projectFiles.fake';

type FailureLogLevel = Parameters<typeof traceChangedFiles>[0]['failureLogLevel'];

// The only boundary the module cannot describe as a value stays mocked: error reporting, whose whole
// job is a side effect. The network is faked through the injected client rather than the api module,
// so the mutation input the Index receives is the thing asserted. Everything below traceChangedFiles
// — the manifest build and its serialization — runs for real against the disk described in `disk`.
vi.mock('@sentry/node', () => ({
  captureException: vi.fn(),
}));

const projectRoot = '/repo/packages/ui';
const configDirectory = `${projectRoot}/.storybook`;

const STORY = './src/Button.stories.tsx';
const PREVIEW = './.storybook/preview.ts';
const DEPENDENCY = './node_modules/react/index.js';
const STORIES_ENTRY = './storybook-stories.js';
const CONFIG_ENTRY = './storybook-config-entry.js';

// The names a builder generates have no file on disk; everything else the stats mention does, which
// is what keeps a test from having to list every source file its stats name.
const SYNTHETIC = ['storybook-stories.js', 'storybook-config-entry.js', '|lazy|'];

const manifestPath = '/repo/packages/ui/storybook-static/.chromatic/turbosnap-manifest.json';

function setup() {
  const disk: InMemoryDisk = {
    directories: {
      [configDirectory]: ['main.ts', 'preview.ts', 'static'],
      [`${configDirectory}/static`]: ['logo.svg'],
    },
    packageVersions: { storybook: '9.1.20' },
    isAbsent: (candidate) => SYNTHETIC.some((name) => candidate.includes(name)),
  };
  const runQuery = vi.fn().mockResolvedValue({
    buildUploadHashes: { build: { turboSnapStatus: 'APPLIED', turboSnapMechanism: 'HASH_BASED' } },
  });
  return { disk, log: new TestLogger(), projectFiles: inMemoryProjectFiles(disk), runQuery };
}

type Fixture = ReturnType<typeof setup>;

describe('traceChangedFiles', () => {
  it('uploads and writes a manifest when the stats build a healthy manifest', async () => {
    const fixture = setup();

    await expect(trace(fixture)).resolves.toEqual({
      status: 'fallback',
      hashBased: { bailed: false },
    });

    expect(uploaded(fixture)).toEqual({
      buildId: 'build-id',
      storybookHash: expect.any(String),
      storybookConfigHashes: {
        preview: expect.any(String),
        storybookVersion: '9.1.20',
        storybookConfigFiles: expect.any(String),
        staticFiles: expect.any(String),
      },
      storyFileHashes: { [STORY]: expect.any(String) },
      flags: { onlyChanged: true },
    });
    expect(writtenManifest(fixture).storybookConfigHashes).toEqual({
      preview: expect.any(String),
      storybookVersion: '9.1.20',
      storybookConfigFiles: expect.any(String),
      staticFiles: expect.any(String),
    });
    // The static dir is nested in the config dir, but its asset isn't a config file.
    expect(writtenManifest(fixture).storybookConfigFiles).toEqual({
      './.storybook/main.ts': expect.any(String),
      [PREVIEW]: expect.any(String),
    });
    expect(writtenManifest(fixture).staticFiles).toEqual({
      './.storybook/static/logo.svg': expect.any(String),
    });
    expect(writtenManifest(fixture).storyFiles).toEqual({ [STORY]: expect.any(String) });
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it('uploads an externals roll-up and writes its detail when --externals matches tracked files', async () => {
    const fixture = setup();
    fixture.disk.trackedFiles = ['/repo/tailwind.config.js', '/repo/packages/ui/src/Button.tsx'];

    await trace(fixture, {}, 'error', { externals: ['tailwind.config.js'] });

    expect(uploaded(fixture).storybookConfigHashes).toEqual(
      expect.objectContaining({ externals: expect.any(String) })
    );
    expect(writtenManifest(fixture).externals).toEqual({
      '../../tailwind.config.js': expect.any(String),
    });
  });

  it('falls back without uploading when manifest construction fails', async () => {
    const fixture = setup();
    // A file the sweep found and then could not read is the one unreadability the module treats as a
    // bug rather than an answer; see ProjectFiles.
    const error = new Error('Could not hash /repo/packages/ui/src/Button.stories.tsx');

    await expect(
      trace(fixture, {
        hashAll: () => {
          throw error;
        },
      })
    ).resolves.toEqual({ status: 'fallback' });

    expect(Sentry.captureException).toHaveBeenCalledWith(error);
    expect(fixture.runQuery).not.toHaveBeenCalled();
  });

  // A repository with nothing committed is the user's to fix, not a bug to report.
  it.each<[FailureLogLevel, FailureLogLevel]>([
    ['error', 'debug'],
    ['debug', 'error'],
  ])('falls back without reporting when git tracks no files (%s)', async (level, otherLevel) => {
    const fixture = setup();
    const error = new NoTrackedFilesError('/repo');

    await expect(
      trace(fixture, { untrackedPaths: () => Promise.reject(error) }, level)
    ).resolves.toEqual({ status: 'fallback' });

    const advice = expect.stringContaining(`${error.message} TurboSnap 2.0 skipped this build.`);
    expect(fixture.log[level]).toHaveBeenCalledWith(advice);
    expect(fixture.log[otherLevel]).not.toHaveBeenCalledWith(advice);
    expect(Sentry.captureException).not.toHaveBeenCalled();
    expect(fixture.runQuery).not.toHaveBeenCalled();
  });

  // A Vitest project without chromaticPlugin({ turboSnap: true }) is the user's to fix, not a bug.
  // The warning's title is searched for in uploaded logs, so it must stay as is.
  it.each<[FailureLogLevel, 'warn' | 'debug']>([
    ['error', 'warn'],
    ['debug', 'debug'],
  ])(
    'warns at %s without reporting when an E2E story reaches no tracked file',
    async (failureLevel, level) => {
      const fixture = setup();
      const uninstrumented: Stats = {
        modules: [{ id: 1, name: STORY, reasons: [{ moduleName: STORIES_ENTRY }] }],
      };

      await expect(
        trace(fixture, {}, failureLevel, {
          stats: uninstrumented,
          e2ePackage: '@chromatic-com/vitest',
        })
      ).resolves.toEqual({ status: 'fallback' });

      const warning = expect.stringMatching(
        new RegExp(
          `TurboSnap found Vitest stories without instrumentation[^]*\\s${STORY}\\n.*chromaticPlugin\\(\\{ turboSnap: true \\}\\)`
        )
      );
      expect(fixture.log[level]).toHaveBeenCalledWith(warning);
      expect(fixture.log.error).not.toHaveBeenCalled();
      expect(Sentry.captureException).not.toHaveBeenCalled();
      expect(fixture.runQuery).not.toHaveBeenCalled();
    }
  );

  it('lists ten uninstrumented stories in the warning and counts the rest', async () => {
    const fixture = setup();
    const stories = Array.from({ length: 12 }, (_, index) => `./src/Story${index + 1}.stories.tsx`);
    const uninstrumented: Stats = {
      modules: stories.map((name, id) => ({ id, name, reasons: [{ moduleName: STORIES_ENTRY }] })),
    };

    await trace(fixture, {}, 'error', {
      stats: uninstrumented,
      e2ePackage: '@chromatic-com/vitest',
    });

    const [[warning]] = vi.mocked(fixture.log.warn).mock.calls as [[string]];
    const listed = stories.filter((story) => warning.includes(`  ${story}\n`));
    expect(listed).toHaveLength(10);
    expect(warning).toContain('  and 2 more\n');
  });

  // Storybook built from the repository root names its stories from there, so they resolve nowhere
  // from the project root. That is the user's to fix with --storybook-base-dir, not a bug to report.
  it.each<[FailureLogLevel, FailureLogLevel]>([
    ['error', 'debug'],
    ['debug', 'error'],
  ])(
    'falls back without reporting when the stories the entry imports are not on disk (%s)',
    async (level, otherLevel) => {
      const fixture = setup();
      const isSynthetic = fixture.disk.isAbsent;
      fixture.disk.isAbsent = (candidate) =>
        candidate.startsWith(`${projectRoot}/packages/`) || !!isSynthetic?.(candidate);
      // Reached through the config entry's require-context rather than the stories entry, so the
      // entry is recognized only through the context.
      const context = String.raw`./packages/ui/src|lazy|/^\.\/.*\.stories\.tsx$/`;
      const builtFromRepositoryRoot: Stats = {
        modules: [
          { id: 1, name: context, reasons: [{ moduleName: CONFIG_ENTRY }] },
          {
            id: 2,
            name: './packages/ui/src/Button.stories.tsx',
            reasons: [{ moduleName: context }],
          },
        ],
      };

      await expect(trace(fixture, {}, level, { stats: builtFromRepositoryRoot })).resolves.toEqual({
        status: 'fallback',
      });

      const advice = expect.stringContaining('could not find your story files');
      expect(fixture.log[level]).toHaveBeenCalledWith(advice);
      expect(fixture.log[level]).toHaveBeenCalledWith(expect.stringContaining(projectRoot));
      expect(fixture.log[otherLevel]).not.toHaveBeenCalledWith(advice);
      expect(Sentry.captureException).not.toHaveBeenCalled();
      expect(fixture.runQuery).not.toHaveBeenCalled();
    }
  );

  // A Storybook with no stories is the user's: on Vite its stories entry is still in the stats but
  // imports nothing, which must not pass for a builder we don't recognize.
  it.each([
    '/virtual:/@storybook/builder-vite/storybook-stories.js',
    'virtual:@storybook/builder-vite/storybook-stories.js',
  ])('falls back without reporting when the stories entry %s imports nothing', async (entry) => {
    const fixture = setup();
    const noStories: Stats = {
      modules: [
        {
          id: 1,
          name: entry,
          reasons: [{ moduleName: '/virtual:/@storybook/builder-vite/vite-app.js' }],
        },
      ],
    };

    await expect(trace(fixture, {}, 'error', { stats: noStories })).resolves.toEqual({
      status: 'fallback',
    });

    expect(fixture.log.error).toHaveBeenCalledWith(
      expect.stringContaining('Storybook may have no stories')
    );
    expect(Sentry.captureException).not.toHaveBeenCalled();
    expect(fixture.runQuery).not.toHaveBeenCalled();
  });

  // A builder whose stories entry we don't recognize is ours to support, so it is reported, and
  // without the project root in the message so every project groups into one issue. A config entry
  // we know doesn't stand in for the stories entry, even when it imports an off-disk module.
  it.each<[string, Stats['modules']]>([
    ['alone', []],
    [
      'next to a known config entry',
      [
        { id: 2, name: 'virtual:preview-runtime', reasons: [{ moduleName: CONFIG_ENTRY }] },
        { id: 3, name: CONFIG_ENTRY },
      ],
    ],
  ])(
    'reports stats with no stories entry it recognizes (%s), without the project root in the message',
    async (_, others) => {
      const fixture = setup();
      const unknownBuilder: Stats = {
        modules: [
          { id: 1, name: STORY, reasons: [{ moduleName: './unknown-builder-stories.js' }] },
          ...others,
        ],
      };

      await expect(trace(fixture, {}, 'error', { stats: unknownBuilder })).resolves.toEqual({
        status: 'fallback',
      });

      expect(Sentry.captureException).toHaveBeenCalledOnce();
      const [reported] = vi.mocked(Sentry.captureException).mock.calls[0];
      expect(reported).toEqual(
        expect.objectContaining({ message: expect.stringContaining('Found no stories entry') })
      );
      expect((reported as Error).message).not.toContain(projectRoot);
      expect(fixture.log.error).toHaveBeenCalledWith(
        'Failed to build manifest for TurboSnap 2.0',
        reported
      );
      expect(fixture.runQuery).not.toHaveBeenCalled();
    }
  );

  // The gitInfo task always sets the root, so its absence is a bug to report, not a state to handle.
  it('reports a missing git root as a failure and falls back without uploading', async () => {
    const fixture = setup();

    await expect(trace(fixture, {}, 'error', { gitRoot: undefined })).resolves.toEqual({
      status: 'fallback',
    });

    expect(fixture.log.error).toHaveBeenCalledWith(
      'Failed to build manifest for TurboSnap 2.0',
      expect.objectContaining({ message: expect.stringContaining('git.rootPath') })
    );
    expect(Sentry.captureException).toHaveBeenCalledOnce();
    expect(fixture.runQuery).not.toHaveBeenCalled();
  });

  it.each<FailureLogLevel>(['error', 'debug'])(
    'surfaces the install advice at the %s level when Storybook cannot be resolved',
    async (level) => {
      const fixture = setup();
      // A checkout with nothing installed: the version lookup is the first thing to notice.
      fixture.disk.packageVersions = {};

      await expect(trace(fixture, {}, level)).resolves.toEqual({ status: 'fallback' });

      expect(fixture.log[level]).toHaveBeenCalledWith(
        expect.stringContaining('must be installed before running Chromatic')
      );
      // How the project is installed is the user's to fix, not a bug to report.
      expect(Sentry.captureException).not.toHaveBeenCalled();
    }
  );

  it('falls back without uploading when writing the manifest fails', async () => {
    const fixture = setup();
    const error = new Error('the manifest directory is gone');

    await expect(
      trace(fixture, {
        writeFile: () => {
          throw error;
        },
      })
    ).resolves.toEqual({ status: 'fallback' });

    expect(Sentry.captureException).toHaveBeenCalledWith(error);
    expect(fixture.runQuery).not.toHaveBeenCalled();
  });

  it('falls back when uploading the hashes to the Index fails', async () => {
    const fixture = setup();
    const error = Object.assign(new Error('request timed out'), { code: 'ETIMEDOUT' });
    fixture.runQuery.mockRejectedValue(error);

    await expect(trace(fixture)).resolves.toEqual({ status: 'fallback' });

    expect(Sentry.captureException).toHaveBeenCalledWith(error);
    // The manifest is still written before the upload, so the failure remains debuggable.
    expect(writtenManifest(fixture).storyFiles).toEqual({ [STORY]: expect.any(String) });
  });

  it('falls back without logging success when the Index refuses the upload', async () => {
    const fixture = setup();
    fixture.runQuery.mockResolvedValue({
      buildUploadHashes: {
        errors: [{ message: 'Uploading hashes is only allowed for announced builds.' }],
      },
    });

    await expect(trace(fixture)).resolves.toEqual({ status: 'fallback' });

    expect(Sentry.captureException).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('Uploading hashes is only allowed for announced builds.'),
      })
    );
    expect(fixture.log.debug).not.toHaveBeenCalledWith(
      expect.stringContaining('Uploaded hashes for TurboSnap 2.0')
    );
  });

  // A build where the Index ran every test should say why hash-based TurboSnap bailed, without
  // changing what the build does.
  it('returns and logs why the Index bailed and still falls back to v1', async () => {
    const fixture = setup();
    fixture.runQuery.mockResolvedValue({
      buildUploadHashes: {
        build: {
          turboSnapStatus: 'BAILED',
          turboSnapMechanism: 'HASH_BASED',
          turboSnapHashBailReason: 'NO_ANCESTOR_HASHES',
        },
      },
    });

    await expect(trace(fixture)).resolves.toEqual({
      status: 'fallback',
      hashBased: { bailed: true, bailReason: 'NO_ANCESTOR_HASHES' },
    });

    expect(fixture.runQuery.mock.calls[0][0]).toContain('turboSnapHashBailReason');
    expect(fixture.log.debug).toHaveBeenCalledWith(
      expect.stringMatching(
        /^Uploaded hashes for TurboSnap 2\.0 .*"turboSnapHashBailReason":"NO_ANCESTOR_HASHES"/
      )
    );
    expect(fixture.log.debug).toHaveBeenCalledWith(
      expect.stringMatching(/^Uploaded hashes for TurboSnap 2\.0 .*"turboSnapStatus":"BAILED"/)
    );
    expect(fixture.log.debug).toHaveBeenCalledWith(
      expect.stringMatching(
        /^Uploaded hashes for TurboSnap 2\.0 .*"turboSnapMechanism":"HASH_BASED"/
      )
    );
    expect(fixture.log.info).not.toHaveBeenCalled();
    expect(fixture.log.error).not.toHaveBeenCalled();
  });

  // Without the turboSnapHash feature the Index records a reason but leaves the build to v1.
  it('returns no hash-based decision when the Index did not apply TurboSnap 2.0', async () => {
    const fixture = setup();
    fixture.runQuery.mockResolvedValue({
      buildUploadHashes: {
        build: {
          turboSnapStatus: null,
          turboSnapMechanism: null,
          turboSnapHashBailReason: 'UNAVAILABLE',
        },
      },
    });

    await expect(trace(fixture)).resolves.toEqual({ status: 'fallback' });
  });

  // The Index still stores the hashes of a build that did not request TurboSnap, but must not apply
  // TurboSnap to it.
  it('tells the Index when the user did not request TurboSnap', async () => {
    const fixture = setup();

    await trace(fixture, {}, 'debug', { onlyChanged: false });

    expect(uploaded(fixture).flags).toEqual({ onlyChanged: false });
  });

  it.each<[FailureLogLevel, FailureLogLevel]>([
    ['error', 'debug'],
    ['debug', 'error'],
  ])('logs a refusal at the level the caller gave (%s)', async (level, otherLevel) => {
    const fixture = setup();
    fixture.runQuery.mockResolvedValue({
      buildUploadHashes: { errors: [{ message: 'Uploading hashes is not allowed.' }] },
    });

    await expect(trace(fixture, {}, level)).resolves.toEqual({ status: 'fallback' });

    expect(fixture.log[level]).toHaveBeenCalledWith(
      'Failed to upload hashes for TurboSnap 2.0',
      expect.objectContaining({
        message: expect.stringContaining('Uploading hashes is not allowed'),
      })
    );
    expect(fixture.log[otherLevel]).not.toHaveBeenCalledWith(
      'Failed to upload hashes for TurboSnap 2.0',
      expect.anything()
    );
  });

  it.each<FailureLogLevel>(['error', 'debug'])(
    'falls back to v1 and advises --storybook-config-dir when the config dir has no main config (%s)',
    async (level) => {
      const fixture = setup();
      fixture.disk.directories = { [configDirectory]: ['preview.ts'] };

      await expect(trace(fixture, {}, level)).resolves.toEqual({ status: 'fallback' });

      expect(fixture.log[level]).toHaveBeenCalledWith(expect.stringContaining(configDirectory));
      expect(fixture.log[level]).toHaveBeenCalledWith(
        expect.stringContaining('--storybook-config-dir')
      );
      // A misconfigured project is the user's to fix, not a CLI bug to report.
      expect(Sentry.captureException).not.toHaveBeenCalled();
      expect(fixture.runQuery).not.toHaveBeenCalled();
      expect(writtenManifest(fixture)).toBeUndefined();
    }
  );

  it('names the refusal even when the Index sends an error without a message', async () => {
    const fixture = setup();
    fixture.runQuery.mockResolvedValue({ buildUploadHashes: { errors: [{}] } });

    await expect(trace(fixture)).resolves.toEqual({ status: 'fallback' });

    expect(fixture.log.error).toHaveBeenCalledWith(
      'Failed to upload hashes for TurboSnap 2.0',
      expect.objectContaining({
        message: 'The backend API rejected the hash upload: unknown error',
      })
    );
  });
});

// Runs the entry point against the fixture's disk, with the fake client as its only network. A
// `patchFiles` override replaces adapter methods for the paths only a failing read or write reaches.
function trace(
  { log, projectFiles, runQuery }: Fixture,
  patchFiles: Partial<ProjectFiles> = {},
  failureLogLevel: FailureLogLevel = 'error',
  overrides: {
    gitRoot?: string;
    externals?: string[];
    onlyChanged?: boolean;
    stats?: Stats;
    e2ePackage?: string;
  } = {}
) {
  return traceChangedFiles({
    log,
    failureLogLevel,
    onlyChanged: true,
    graphqlClient: { runQuery } as unknown as GraphQLClient,
    buildId: 'build-id',
    stats: stats(),
    manifestPath,
    projectRoot,
    gitRoot: '/repo',
    untraced: [],
    configDir: configDirectory,
    staticDirs: [`${configDirectory}/static`],
    externals: [],
    projectFiles: { ...projectFiles, ...patchFiles },
    ...overrides,
  });
}

// A stats file describing a healthy graph: a story imported by the stories entry, the preview
// imported by the config entry, and the one `node_modules` file that makes a dependency visible.
function stats(): Stats {
  return {
    modules: [
      { id: 1, name: STORY, reasons: [{ moduleName: STORIES_ENTRY }] },
      { id: 2, name: PREVIEW, reasons: [{ moduleName: CONFIG_ENTRY }] },
      { id: 3, name: DEPENDENCY, reasons: [{ moduleName: STORY }] },
    ],
  };
}

// The mutation input the Index received, or undefined when nothing was uploaded.
function uploaded({ runQuery }: Fixture) {
  return runQuery.mock.calls[0]?.[1]?.input;
}

// The diagnostic manifest as written, or undefined when none was written.
function writtenManifest({ disk }: Fixture) {
  const contents = disk.writtenFiles?.[manifestPath];
  return contents === undefined ? undefined : JSON.parse(contents);
}
