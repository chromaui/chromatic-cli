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
  const { flags } = parseMainCommand(addMainOptions(new Command()), argv);
  return resolveOptions({ argv, flags, env: {}, ...input });
};

// A package script's flags, as doctor reads them.
const script = (argv: string[]) => parseMainCommand(addMainOptions(new Command()), argv).flags;

describe('sources', () => {
  it('names no flag, config file or override when nothing is set', () => {
    const { sources } = resolve([]);
    // Anything here is a reader adding a default, or the parser filling one in as a flag.
    const set = Object.entries(sources).filter(([, source]) =>
      ['config', 'flag', 'override'].includes(source)
    );
    expect(set).toEqual([]);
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

  it("takes the config file's fileHashing over its fallback, and the flag over both", () => {
    const configuration = { fileHashing: false };
    expect(resolve([], { configuration })).toMatchObject({
      options: { fileHashing: false },
      sources: { fileHashing: 'config' },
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

  it("puts a package script's flags between the config file and the command line", () => {
    const configuration = { logFile: 'config.log', fileHashing: true };
    const packageScript = script(['--log-file', 'script.log', '--no-file-hashing']);
    expect(resolve([], { configuration, packageScript })).toMatchObject({
      options: { logFile: 'script.log', fileHashing: false },
      sources: { logFile: 'packageScript', fileHashing: 'packageScript' },
    });
    expect(resolve(['--log-file', 'flag.log'], { configuration, packageScript })).toMatchObject({
      options: { logFile: 'flag.log', fileHashing: false },
      sources: { logFile: 'flag', fileHashing: 'packageScript' },
    });
    // What the parser fills in for the script isn't the script's, so the config file still decides.
    const unset = resolve([], { configuration: { fileHashing: false }, packageScript: script([]) });
    expect(unset).toMatchObject({
      options: { fileHashing: false },
      sources: { fileHashing: 'config' },
    });
    // A build reads the script's flags with the command line's, so it stops on them too.
    expect(() => resolve([], { packageScript: script(['--patch-build', 'a...a']) })).toThrow(
      duplicatePatchBuild()
    );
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

  // Each run breaks two rules validateOptions checks one after the other, and stops with the earlier one.
  it.each([
    [['--repository-slug', 'you', '--branch-name', 'me:feat'], invalidRepositorySlug()],
    [
      ['--branch-name', 'me:feat', '--repository-slug', 'you/app', '--patch-build', 'feat'],
      invalidOwnerName('me', 'you'),
    ],
    [['--patch-build', 'feat', '--only-story-names', 'Button'], invalidPatchBuild()],
    [['--patch-build', 'main...main', '--only-story-names', 'Button'], duplicatePatchBuild()],
    [['--only-story-names', 'Button', '--playwright', '--vitest'], invalidOnlyStoryNames()],
    [
      ['--playwright', '--vitest', '--only-changed', '--only-story-files', 'a.stories.ts'],
      invalidSingularOptions(['--playwright', '--vitest']),
    ],
    [
      ['--only-changed', '--only-story-names', 'A/B', '--only-story-files', 'a.stories.ts'],
      invalidSingularOptions(['--only-changed', '--only-story-files']),
    ],
    [
      [
        '--only-story-files',
        'a.ts',
        '--only-story-names',
        'A/B',
        '--no-only-changed',
        '--untraced',
        'b',
      ],
      invalidSingularOptions(['--only-story-files', '--only-story-names']),
    ],
    [
      ['--no-only-changed', '--externals', '*.css', '--untraced', 'a.ts'],
      incompatibleOptions(['--untraced', '--no-only-changed']),
    ],
    [
      ['--no-only-changed', '--trace-changed', '--externals', '*.css'],
      incompatibleOptions(['--externals', '--no-only-changed']),
    ],
    [
      ['--no-only-changed', '--junit-report', '--exit-once-uploaded', '--trace-changed'],
      incompatibleOptions(['--trace-changed', '--no-only-changed']),
    ],
    [
      ['-b', 'build', '--build-command', 'nx sb', '--junit-report', '--exit-once-uploaded'],
      incompatibleOptions(['--junit-report', '--exit-once-uploaded']),
    ],
    [
      ['--build-command', 'nx sb', '-b', 'build'],
      incompatibleOptions(['--build-script-name', '--build-command']),
    ],
    [
      ['--junit-report', 'report.txt', '--build-command', 'nx sb'],
      dependentOption('--build-command', '--output-dir'),
    ],
    [
      ['--junit-report', 'report.txt', '--exit-once-uploaded'],
      incompatibleOptions(['--junit-report', '--exit-once-uploaded']),
    ],
    // Named in the order the rule lists them, not the order they were given.
    [
      ['--cypress', '--playwright', '-d', 'storybook-static'],
      invalidSingularOptions(['--storybook-build-dir', '--playwright', '--cypress']),
    ],
  ])('stops %j with the earlier rule', (argv, message) => {
    expect(() => resolve(argv)).toThrow(message);
  });

  it.each([
    // Unset or a branch glob, TurboSnap may be on, so nothing that needs it conflicts.
    [['--untraced', 'a.ts', '--externals', '*.css', '--trace-changed']],
    [['--only-changed', 'main', '--untraced', 'a.ts', '--trace-changed']],
    [['--patch-build', 'feat...main', '--repository-slug', 'me/app', '--branch-name', 'me:feat']],
    [['--build-command', 'nx sb', '-o', 'out', '--junit-report', 'report.xml']],
    [['--only-story-names', '*/Primary', '-d', 'storybook-static']],
  ])('lets %j through', (argv) => {
    expect(() => resolve(argv)).not.toThrow();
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
