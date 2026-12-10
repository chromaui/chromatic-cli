import chalk from 'chalk';
import { describe, expect, it, vi } from 'vitest';

import { Context } from '../types';
import getEnvironment from './getEnvironment';
import getOptions from './getOptions';
import parseArguments from './parseArguments';
import TestLogger from './testLogger';

// Make sure we don't print any colors so we can match against plain strings
chalk.level = 0;

vi.mock('./getEnvironment', () => ({
  default: () => ({ CHROMATIC_PROJECT_TOKEN: 'env-code' }),
}));

const getContext = (argv: string[]): Context => {
  const environment = getEnvironment();
  const log = new TestLogger();
  const packageJson = {
    scripts: {
      storybook: 'start-storybook',
      notStorybook: 'lint',
      'build-storybook': 'build-storybook',
      otherBuildStorybook: 'build-storybook',
    },
  };
  return { env: environment, log, packageJson, ...parseArguments(argv) } as any;
};

describe('getOptions', () => {
  it('sets reasonable defaults', async () => {
    expect(getOptions(getContext(['--project-token', 'cli-code']))).toMatchObject({
      projectToken: 'cli-code',
      fromCI: !!process.env.CI,
      dryRun: false,
      debug: false,
      autoAcceptChanges: false,
      exitZeroOnChanges: false,
      exitOnceUploaded: false,
      diagnosticsFile: undefined,
      interactive: false,
      isLocalBuild: false,
      originalArgv: ['--project-token', 'cli-code'],

      onlyChanged: undefined,
      onlyStoryFiles: undefined,
      onlyStoryNames: undefined,
      untraced: undefined,
      externals: undefined,
      traceChanged: undefined,
      list: undefined,
      logFile: 'chromatic.log',
      skip: undefined,
      forceRebuild: undefined,
      junitReport: undefined,
      zip: undefined,

      ignoreLastBuildOnBranch: undefined,
      preserveMissingSpecs: undefined,

      buildScriptName: 'build-storybook',
      outputDir: undefined,
      storybookBuildDir: undefined,
      storybookBaseDir: undefined,
      storybookConfigDir: undefined,
      storybookLogFile: 'build-storybook.log',

      ownerName: undefined,
      repositorySlug: undefined,
      branchName: '',
      patchHeadRef: undefined,
      patchBaseRef: undefined,
      uploadMetadata: undefined,
    });
  });

  it.each(['playwright', 'cypress', 'vitest'])(
    'sets storybookLogFile to default e2e when %s is set',
    async (e2eIntegration) => {
      expect(getOptions(getContext([`--${e2eIntegration}`]))).toMatchObject({
        [e2eIntegration]: true,
        storybookLogFile: 'build-archive.log',
      });
    }
  );

  it('throws when multiple e2e integrations are set at once', async () => {
    expect(() =>
      getOptions(getContext(['--projectToken', 'example', '--playwright', '--cypress', '--vitest']))
    ).toThrowErrorMatchingInlineSnapshot(
      `[Error: ✖ You can only use one of --playwright, --cypress, --vitest]`
    );
  });

  it('picks up project-token from environment', async () => {
    expect(getOptions(getContext([]))).toMatchObject({
      projectToken: 'env-code',
    });
  });

  it('allows you to override defaults for boolean options', async () => {
    expect(
      getOptions(
        getContext([
          '--ci',
          '--auto-accept-changes',
          '--exit-zero-on-changes',
          '--exit-once-uploaded',
          '--skip',
          '--debug',
          '--no-interactive',
          '--no-storybook-log-file',
        ])
      )
    ).toMatchObject({
      skip: true,
      fromCI: true,
      autoAcceptChanges: true,
      exitZeroOnChanges: true,
      exitOnceUploaded: true,
      debug: true,
      interactive: false,
      storybookLogFile: false,
    });
  });

  it.each([
    [['--no-only-changed'], { onlyChanged: false, noOnlyChanged: undefined }],
    [['--no-only-changed', '--debug'], { onlyChanged: false, noOnlyChanged: undefined }],
    [['--no-only-changed='], { onlyChanged: false, noOnlyChanged: undefined }],
    [['--only-changed=false'], { onlyChanged: false, noOnlyChanged: undefined }],
    [['--no-only-changed=true'], { onlyChanged: false, noOnlyChanged: undefined }],
    [['--no-only-changed', 'true'], { onlyChanged: false, noOnlyChanged: undefined }],
    [['--no-only-changed=false'], { onlyChanged: true, noOnlyChanged: undefined }],
    [['--no-only-changed=release/**'], { onlyChanged: undefined, noOnlyChanged: 'release/**' }],
    [['--no-only-changed', 'release/**'], { onlyChanged: undefined, noOnlyChanged: 'release/**' }],
    [
      ['--only-changed', 'feature/**', '--no-only-changed', 'feature/legacy-*'],
      { onlyChanged: 'feature/**', noOnlyChanged: 'feature/legacy-*' },
    ],
  ])('reads %o as onlyChanged and noOnlyChanged', (argv, expected) => {
    const options = getOptions(getContext(argv));
    expect({ onlyChanged: options.onlyChanged, noOnlyChanged: options.noOnlyChanged }).toEqual(
      expected
    );
  });

  it.each([
    [['--no-only-changed', '--no-only-changed=main']],
    [['--no-only-changed=main', '--no-only-changed']],
    [['--no-only-changed', '--no-only-changed', 'main']],
    [['--no-only-changed', '--no-only-changed']],
  ])('rejects %o, which sets --no-only-changed twice', (argv) => {
    expect(() => getOptions(getContext(argv))).toThrow(
      'The flag --no-only-changed can only be set once.'
    );
  });

  it('ignores --no-only-changed after --', () => {
    expect(
      getOptions(getContext(['--no-only-changed', '--', '--no-only-changed=main'])).onlyChanged
    ).toBe(false);
  });

  it('allows you to specify alternate build script', async () => {
    expect(getOptions(getContext(['--build-script-name', 'otherBuildStorybook']))).toMatchObject({
      buildScriptName: 'otherBuildStorybook',
    });
  });

  it('allows you to pass both a build script and a directory', async () => {
    expect(() =>
      getOptions(getContext(['-b', 'build:storybook', '--storybook-build-dir', '/tmp/dir']))
    ).not.toThrow();
  });

  it('allows you to specify the branch name', async () => {
    expect(getOptions(getContext(['--branch-name', 'my/branch']))).toMatchObject({
      branchName: 'my/branch',
    });
    expect(getOptions(getContext(['--branch-name', 'owner:my/branch']))).toMatchObject({
      branchName: 'my/branch',
      ownerName: 'owner',
    });
  });

  it('allows you to specify the repository slug', async () => {
    expect(getOptions(getContext(['--repository-slug', 'owner/repo']))).toMatchObject({
      ownerName: 'owner',
      repositorySlug: 'owner/repo',
    });
  });

  it('checks whether branch name and repository slug contain a conflicting owner name', async () => {
    expect(
      getOptions(
        getContext(['--branch-name', 'owner:my/branch', '--repository-slug', 'owner/repo'])
      )
    ).toMatchObject({
      branchName: 'my/branch',
      ownerName: 'owner',
      repositorySlug: 'owner/repo',
    });
    expect(() =>
      getOptions(
        getContext(['--branch-name', 'owner:my/branch', '--repository-slug', 'another/repo'])
      )
    ).toThrow('Invalid value for --branch-name and/or --repository-slug');
  });

  it('supports arrays, removing empty values', async () => {
    const flags = ['--only-changed', '--externals', 'foo', '--externals', '', '--externals', 'bar'];
    expect(getOptions(getContext(flags))).toMatchObject({ externals: ['foo', 'bar'] });
  });

  it('allows you to set options with configuration', async () => {
    expect(
      getOptions({ ...getContext([]), configuration: { projectToken: 'config-token' } })
    ).toMatchObject({
      projectToken: 'config-token',
    });
  });

  // An empty CI secret must stop the build, not fall through to another project's token.
  it.each([
    ['--project-token', ['--project-token', ''], 'config-token'],
    ['config file projectToken', [], ''],
  ])('stops on an empty %s', async (_, flags, configToken) => {
    expect(() =>
      getOptions({ ...getContext(flags), configuration: { projectToken: configToken } })
    ).toThrow('Missing project token');
  });

  it('allows you to override configuration with flags', async () => {
    expect(
      getOptions({
        ...getContext(['--project-token', 'cli-token']),
        configuration: { projectToken: 'config-token' },
      })
    ).toMatchObject({
      projectToken: 'cli-token',
    });
  });

  it.each([
    [[], 'config.log', 'config.log'],
    [[], false, false],
    [[], true, 'build-storybook.log'],
    [['--playwright'], true, 'build-archive.log'],
    [['--playwright'], false, false],
    [['--storybook-log-file', 'flag.log'], 'config.log', 'flag.log'],
    [['--storybook-log-file', 'flag.log'], false, 'flag.log'],
    [['--no-storybook-log-file'], 'config.log', false],
  ])(
    'with %j and storybookLogFile %j in configuration, logs to %j',
    (argv, configured, expected) => {
      const ctx = { ...getContext(argv), configuration: { storybookLogFile: configured } };
      expect(getOptions(ctx).storybookLogFile).toBe(expected);
    }
  );

  it('allows you to set options with extraOptions', async () => {
    expect(
      getOptions({ ...getContext([]), extraOptions: { projectToken: 'extra-token' } })
    ).toMatchObject({
      projectToken: 'extra-token',
    });
  });

  it('allows you to override flags with extraOptions', async () => {
    expect(
      getOptions({
        ...getContext(['--project-token', 'cli-token']),
        extraOptions: { projectToken: 'extra-token' },
      })
    ).toMatchObject({
      projectToken: 'extra-token',
    });
  });

  it('implicitly enables diagnostics and log file when using debug or uploadMetadata', async () => {
    expect(getOptions(getContext(['--debug']))).toMatchObject({
      diagnosticsFile: 'chromatic-diagnostics.json',
      logFile: 'chromatic.log',
      debug: true,
    });
    expect(getOptions(getContext(['--upload-metadata']))).toMatchObject({
      diagnosticsFile: 'chromatic-diagnostics.json',
      logFile: 'chromatic.log',
      uploadMetadata: true,
    });
  });

  it('writes a log file by default, but allows a custom path or disabling it', async () => {
    expect(getOptions(getContext(['--project-token', 'cli-code']))).toMatchObject({
      logFile: 'chromatic.log',
    });
    expect(
      getOptions(getContext(['--project-token', 'cli-code', '--log-file', 'custom.log']))
    ).toMatchObject({
      logFile: 'custom.log',
    });
    expect(getOptions(getContext(['--project-token', 'cli-code', '--no-log-file']))).toMatchObject({
      logFile: false,
    });
  });

  it('respects a logFile path from the config file when no flag is passed', () => {
    const ctx = {
      ...getContext(['--project-token', 'cli-code']),
      configuration: { logFile: 'config.log' },
    };
    expect(getOptions(ctx)).toMatchObject({ logFile: 'config.log' });
  });

  it('does not persist the log file when it is not explicitly configured', () => {
    // The default log file is temporary (cleaned up after the run)
    expect(getOptions(getContext(['--project-token', 'cli-code']))).toMatchObject({
      logFile: 'chromatic.log',
      persistLogFile: false,
    });

    // Disabling the log file leaves nothing to persist
    expect(getOptions(getContext(['--project-token', 'cli-code', '--no-log-file']))).toMatchObject({
      logFile: false,
      persistLogFile: false,
    });
  });

  it('persists an explicitly configured log file', () => {
    // An explicit path is kept after the run
    expect(
      getOptions(getContext(['--project-token', 'cli-code', '--log-file', 'custom.log']))
    ).toMatchObject({
      logFile: 'custom.log',
      persistLogFile: true,
    });

    // A path from the config file is kept
    expect(
      getOptions({
        ...getContext(['--project-token', 'cli-code']),
        configuration: { logFile: 'config.log' },
      })
    ).toMatchObject({
      logFile: 'config.log',
      persistLogFile: true,
    });
  });

  it('does not persist the diagnostics file when it is not explicitly configured', () => {
    // No diagnostics file is enabled by default, so there is nothing to persist
    expect(getOptions(getContext(['--project-token', 'cli-code']))).toMatchObject({
      persistDiagnosticsFile: false,
    });

    // The diagnostics file implicitly enabled by --upload-metadata is temporary
    expect(
      getOptions(getContext(['--project-token', 'cli-code', '--upload-metadata']))
    ).toMatchObject({
      diagnosticsFile: 'chromatic-diagnostics.json',
      persistDiagnosticsFile: false,
    });
  });

  it('persists an explicitly configured diagnostics file', () => {
    // An explicit path is kept after the run
    expect(
      getOptions(getContext(['--project-token', 'cli-code', '--diagnostics-file', 'custom.json']))
    ).toMatchObject({
      diagnosticsFile: 'custom.json',
      persistDiagnosticsFile: true,
    });

    // A path from the config file is kept
    expect(
      getOptions({
        ...getContext(['--project-token', 'cli-code']),
        configuration: { diagnosticsFile: 'config.json' },
      })
    ).toMatchObject({
      diagnosticsFile: 'config.json',
      persistDiagnosticsFile: true,
    });
  });

  it('keeps the default log and diagnostics files when --debug is set', () => {
    expect(getOptions(getContext(['--project-token', 'cli-code', '--debug']))).toMatchObject({
      logFile: 'chromatic.log',
      persistLogFile: true,
      diagnosticsFile: 'chromatic-diagnostics.json',
      persistDiagnosticsFile: true,
    });
  });

  it('allows you to specify a diagnostics file name', async () => {
    expect(getOptions(getContext(['--diagnostics-file', 'output.json']))).toMatchObject({
      diagnosticsFile: 'output.json',
    });
  });

  it.each([
    { configured: undefined, expected: undefined },
    { configured: 30, expected: 30_000 },
  ])(
    'reads a configured gitTimeout of $configured seconds as $expected milliseconds',
    ({ configured, expected }) => {
      const ctx = { ...getContext([]), configuration: { gitTimeout: configured } };
      expect(getOptions(ctx).gitTimeout).toBe(expected);
    }
  );
});

const withScripts = (scripts: Record<string, string>) => ({
  ...getContext([]),
  packageJson: { scripts },
});

describe('buildScriptName', () => {
  it('falls back to a script that runs build-storybook under another name', () => {
    const ctx = withScripts({ otherBuildStorybook: 'build-storybook --stats-json' });
    expect(getOptions(ctx).buildScriptName).toBe('otherBuildStorybook');
  });

  it('names the conventional script when there is nothing to find', () => {
    expect(getOptions(withScripts({ lint: 'eslint .' })).buildScriptName).toBe('build-storybook');
  });
});
