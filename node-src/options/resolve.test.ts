import { Command } from 'commander';
import { describe, expect, it, vi } from 'vitest';

import dependentOption from '../ui/messages/errors/dependentOption';
import duplicatePatchBuild from '../ui/messages/errors/duplicatePatchBuild';
import incompatibleOptions from '../ui/messages/errors/incompatibleOptions';
import invalidOnlyStoryNames from '../ui/messages/errors/invalidOnlyStoryNames';
import invalidOwnerName from '../ui/messages/errors/invalidOwnerName';
import invalidPatchBuild from '../ui/messages/errors/invalidPatchBuild';
import invalidReportPath from '../ui/messages/errors/invalidReportPath';
import invalidRepositorySlug from '../ui/messages/errors/invalidRepositorySlug';
import invalidSingularOptions from '../ui/messages/errors/invalidSingularOptions';
import missingProjectToken from '../ui/messages/errors/missingProjectToken';
import {
  addMainOptions,
  type Flags,
  parseMainCommand,
  requireProjectToken,
  resolveOptions,
} from '.';

const resolve = (
  argv: string[],
  input: Omit<Partial<Parameters<typeof resolveOptions>[0]>, 'argv' | 'flags'> = {}
) => {
  const { flags, parserDefaults } = parseMainCommand(addMainOptions(new Command()), argv);
  return resolveOptions({ argv, flags, parserDefaults, env: {}, ...input });
};

describe('sources', () => {
  it('names no flag, config file or override when nothing is set', () => {
    const { sources } = resolve([]);
    // A flag the parser fills in isn't the user's; anything else here is a reader adding a default.
    const set = Object.entries(sources).filter(([, source]) =>
      ['config', 'flag', 'override', 'knownQuirk'].includes(source)
    );
    expect(set).toEqual([['fileHashing', 'knownQuirk']]);
  });

  it('takes each layer over the ones before it', () => {
    const configuration = { logFile: 'config.log', projectToken: 'chpt_config' };
    const environment = { CHROMATIC_PROJECT_TOKEN: 'chpt_env' };
    expect(resolve([], { env: environment })).toMatchObject({
      options: { logFile: 'chromatic.log', projectToken: 'chpt_env' },
      sources: { logFile: 'fallback', projectToken: 'environment' },
    });
    expect(resolve([], { env: environment, configuration })).toMatchObject({
      options: { logFile: 'config.log', projectToken: 'chpt_config' },
      sources: { logFile: 'config', projectToken: 'config' },
    });
    expect(resolve(['--log-file', 'flag.log', '-t', 'chpt_flag'], { configuration })).toMatchObject(
      {
        options: { logFile: 'flag.log', projectToken: 'chpt_flag' },
        sources: { logFile: 'flag', projectToken: 'flag' },
      }
    );
    const overrides = { logFile: 'override.log' };
    expect(resolve(['--log-file', 'flag.log'], { configuration, overrides })).toMatchObject({
      options: { logFile: 'override.log' },
      sources: { logFile: 'override' },
    });
  });

  it('stops at an empty token, so a blank CI secret never falls through to another project', () => {
    const environment = { CHROMATIC_PROJECT_TOKEN: 'chpt_env' };
    const { options, sources } = resolve(['-t', ''], {
      env: environment,
      configuration: { projectToken: 'x' },
    });
    expect(options.projectToken).toBeUndefined();
    expect(sources.projectToken).toBe('flag');
    expect(() => requireProjectToken(options)).toThrow(missingProjectToken());
  });

  it("keeps the parser's fileHashing over the config file, as a known quirk", () => {
    const configuration = { fileHashing: false };
    expect(resolve([], { configuration })).toMatchObject({
      options: { fileHashing: true },
      sources: { fileHashing: 'knownQuirk' },
    });
    expect(resolve(['--no-file-hashing'], { configuration })).toMatchObject({
      options: { fileHashing: false },
      sources: { fileHashing: 'flag' },
    });
  });

  it("leaves the config file's Storybook log for the Action's null input", () => {
    const flags = { storybookLogFile: null } as unknown as Flags;
    const configuration = { storybookLogFile: 'custom.log' };
    expect(resolveOptions({ argv: [], flags, configuration, env: {} })).toMatchObject({
      options: { storybookLogFile: 'custom.log' },
      sources: { storybookLogFile: 'config' },
    });
    expect(resolveOptions({ argv: [], flags, env: {} }).options).toMatchObject({
      storybookLogFile: 'build-storybook.log',
    });
  });

  it('calls the flags that set other options flags', () => {
    const { sources } = resolve(['--ci', '--branch-name', 'me:feat', '--patch-build', 'a...b']);
    expect(sources).toMatchObject({
      fromCI: 'flag',
      branchName: 'flag',
      ownerName: 'flag',
      patchHeadRef: 'flag',
      patchBaseRef: 'flag',
    });
  });
});

describe('validation', () => {
  it.each([
    [['--playwright', '--vitest'], invalidSingularOptions(['--playwright', '--vitest'])],
    [['--repository-slug', 'owner'], invalidRepositorySlug()],
    [['--branch-name', 'me:feat', '--repository-slug', 'you/app'], invalidOwnerName('me', 'you')],
    [['--patch-build', 'feat'], invalidPatchBuild()],
    [['--patch-build', 'main...main'], duplicatePatchBuild()],
    [['--only-story-names', 'Button'], invalidOnlyStoryNames()],
    [
      ['--only-changed', '--only-story-files', 'a.stories.ts'],
      invalidSingularOptions(['--only-changed', '--only-story-files']),
    ],
    [
      ['--only-story-files', 'a.stories.ts', '--only-story-names', 'A/B'],
      invalidSingularOptions(['--only-story-files', '--only-story-names']),
    ],
    [
      ['--only-changed', '--only-story-names', 'A/B'],
      invalidSingularOptions(['--only-changed', '--only-story-names']),
    ],
    [
      ['--no-only-changed', '--trace-changed'],
      incompatibleOptions(['--trace-changed', '--no-only-changed']),
    ],
    [
      ['--no-only-changed', '--externals', '*.css'],
      incompatibleOptions(['--externals', '--no-only-changed']),
    ],
    [
      ['--junit-report', '--exit-once-uploaded'],
      incompatibleOptions(['--junit-report', '--exit-once-uploaded']),
    ],
    [
      ['-b', 'build', '--build-command', 'nx sb', '-o', 'out'],
      incompatibleOptions(['--build-script-name', '--build-command']),
    ],
    [['--build-command', 'nx sb'], dependentOption('--build-command', '--output-dir')],
    [['--junit-report', 'report.txt'], invalidReportPath()],
  ])('stops %j', (argv, message) => {
    expect(() => resolve(argv)).toThrow(message);
  });

  it('turns TurboSnap off from the config file before checking what needs it', () => {
    expect(() =>
      resolve(['--untraced', 'a.ts'], { configuration: { onlyChanged: false } })
    ).toThrow(incompatibleOptions(['--untraced', '--no-only-changed']));
  });

  it('turns the logger to debug before an option error, as the rest of a debug run prints', () => {
    const log = { setLevel: vi.fn(), setInteractive: vi.fn() };
    const configuration = { debug: true };
    expect(() => resolve(['--build-command', 'nx sb'], { configuration, log })).toThrow();
    expect(log.setLevel).toHaveBeenCalledWith('debug');
    expect(log.setInteractive).toHaveBeenCalledWith(false);
  });
});

describe('requireProjectToken', () => {
  it('lets a user token stand in for the project token', () => {
    expect(() => requireProjectToken({ userToken: 'user' })).not.toThrow();
    expect(() => requireProjectToken({})).toThrow(missingProjectToken());
  });
});
