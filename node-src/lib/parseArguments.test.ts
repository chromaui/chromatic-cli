import { describe, expect, it } from 'vitest';

import { createDoctorCommand, createTraceCommand } from '../../bin-src/commands';
import { ArgumentError } from '../failure';
import { parseMainCommand } from '../options';
import parseArguments from './parseArguments';
import { adaptArgv, parseCommand } from './parseCommand';

// Parses, expecting the arguments to be refused with exit 254 before anything runs.
const refusal = (parse: () => unknown) => {
  try {
    parse();
  } catch (err) {
    expect(err).toBeInstanceOf(ArgumentError);
    expect((err as ArgumentError).exitCode).toBe(254);
    return (err as Error).message;
  }
  throw new Error('Expected the arguments to be refused');
};

// What every parse returns for flags that aren't set.
const DEFAULTS = {
  projectToken: [],
  outputDir: [],
  storybookBuildDir: [],
  externals: [],
  onlyStoryFiles: [],
  onlyStoryNames: [],
  untraced: [],
  interactive: true,
};

describe('parseArguments', () => {
  it.each<[string[], Record<string, unknown>]>([
    [[], {}],

    // The project token, in every form, repeatable.
    [['--project-token', 'chpt_a'], { projectToken: ['chpt_a'] }],
    [['--project-token=chpt_a'], { projectToken: ['chpt_a'] }],
    [['-t', 'chpt_a'], { projectToken: ['chpt_a'] }],
    [['-t=chpt_a'], { projectToken: ['chpt_a'] }],
    [['--projectToken', 'chpt_a'], { projectToken: ['chpt_a'] }],
    [['-t', 'a', '--project-token', 'b', '-t', 'c'], { projectToken: ['a', 'b', 'c'] }],

    // TurboSnap: a bare optional value reads as '', which resolveOptions takes as "on".
    [['--only-changed'], { onlyChanged: '' }],
    [['--only-changed', 'main'], { onlyChanged: 'main' }],
    [['--only-changed=main'], { onlyChanged: 'main' }],
    [['--only-changed=false'], { onlyChanged: 'false' }],
    [['--only-changed=true'], { onlyChanged: 'true' }],
    [['--only-changed', '!(main)'], { onlyChanged: '!(main)' }],
    [['--only-changed', 'feature/**'], { onlyChanged: 'feature/**' }],
    [['--only-changed', '--dry-run'], { onlyChanged: '', dryRun: true }],
    [['--only-changed', '-t', 'x'], { onlyChanged: '', projectToken: ['x'] }],
    [['--no-only-changed'], { onlyChanged: false }],
    [
      ['--untraced', 'src/**/*.css', '--untraced', '{a,b}/*.ts'],
      { untraced: ['src/**/*.css', '{a,b}/*.ts'] },
    ],
    [['--untraced', 'a,b'], { untraced: ['a,b'] }],
    [
      ['--externals', '*.scss', '--externals', '{a,b}/*.ts', '--only-changed'],
      { externals: ['*.scss', '{a,b}/*.ts'], onlyChanged: '' },
    ],
    [
      ['--storybook-base-dir', String.raw`packages\ui`, '--storybook-config-dir', '.sb'],
      { storybookBaseDir: String.raw`packages\ui`, storybookConfigDir: '.sb' },
    ],
    [['--trace-changed'], { traceChanged: '' }],
    [['--trace-changed', 'expanded'], { traceChanged: 'expanded' }],

    // Branch flags.
    [['--skip'], { skip: '' }],
    [['--skip', ''], { skip: '' }],
    [['--skip', 'dependabot/**'], { skip: 'dependabot/**' }],
    [['--skip', '--zip'], { skip: '', zip: true }],
    [['--no-skip'], { skip: false }],
    [['--no-branch-name'], { branchName: false }],
    [['--no-externals'], { externals: [false] }],
    [['--no-project-token'], { projectToken: [false] }],
    [['--no-untraced', '--untraced', 'src/**'], { untraced: [false, 'src/**'] }],
    [['--untraced', 'src/**', '--no-untraced'], { untraced: ['src/**', false] }],
    [['--exit-zero-on-changes'], { exitZeroOnChanges: '' }],
    [
      ['--auto-accept-changes', 'main', '--exit-once-uploaded'],
      { autoAcceptChanges: 'main', exitOnceUploaded: '' },
    ],
    [['--force-rebuild'], { forceRebuild: '' }],
    [['--branch-name', 'owner:branch'], { branchName: 'owner:branch' }],
    [['--repository-slug', 'owner/repo'], { repositorySlug: 'owner/repo' }],
    [['--patch-build', 'head...base'], { patchBuild: 'head...base' }],
    [['--ignore-last-build-on-branch', 'feature/*'], { ignoreLastBuildOnBranch: 'feature/*' }],
    [['--only-story-files', 'src/**/*.stories.tsx'], { onlyStoryFiles: ['src/**/*.stories.tsx'] }],
    [['--only-story-names', 'Path/To/Story'], { onlyStoryNames: ['Path/To/Story'] }],

    // Building Storybook.
    [['-b', 'build:sb'], { buildScriptName: 'build:sb' }],
    [['-b', '-t', 'x'], { buildScriptName: '', projectToken: ['x'] }],
    // -b requires a value, so it takes the rest of its group, as -t does.
    [['-bt', 'x'], { buildScriptName: 't' }],
    [['--build-script-name', 'build:sb'], { buildScriptName: 'build:sb' }],
    [['--build_script_name', 'build:sb'], { buildScriptName: 'build:sb' }],
    [
      ['--build-command', 'nx run ui:build-storybook --output-path x', '-o', 'x'],
      { buildCommand: 'nx run ui:build-storybook --output-path x', outputDir: ['x'] },
    ],
    [['-o', 'dist', '-o', 'dist2'], { outputDir: ['dist', 'dist2'] }],
    [['-o=dist'], { outputDir: ['dist'] }],
    [['-d', 'storybook-static'], { storybookBuildDir: ['storybook-static'] }],
    [['-c', 'chromatic.config.json'], { configFile: 'chromatic.config.json' }],
    [
      ['--config-file', String.raw`cfg\chromatic.json`],
      { configFile: String.raw`cfg\chromatic.json` },
    ],

    // Output files: a bare optional value is '', and --no-<flag> turns them off.
    [['--junit-report'], { junitReport: '' }],
    [['--junit-report', 'out.xml'], { junitReport: 'out.xml' }],
    [['--diagnostics-file'], { diagnosticsFile: '' }],
    [['--diagnostics-file', 'd.json'], { diagnosticsFile: 'd.json' }],
    [['--diagnostics-file=false'], { diagnosticsFile: 'false' }],
    [['--no-diagnostics-file'], { diagnosticsFile: false }],
    [['--log-file'], { logFile: '' }],
    [['--log-file', 'x.log'], { logFile: 'x.log' }],
    [['--no-log-file'], { logFile: false }],
    [['--storybook-log-file'], { storybookLogFile: '' }],
    [['--no-storybook-log-file'], { storybookLogFile: false }],
    [['--log-level', 'debug'], { logLevel: 'debug' }],
    [['--log-level=debug'], { logLevel: 'debug' }],
    [['--log-prefix', ''], { logPrefix: '' }],
    [['--log-prefix', '[sb]'], { logPrefix: '[sb]' }],
    [['--log-prefix', '--dry-run'], { logPrefix: '', dryRun: true }],
    [['--log-prefix', '-x'], { logPrefix: '-x' }],
    [['--log-prefix=--x'], { logPrefix: '--x' }],

    // Booleans, negated, with =true|false, repeated, and in other spellings.
    [['--upload-metadata'], { uploadMetadata: true }],
    [['--no-upload-metadata'], { uploadMetadata: false }],
    [['--no-file-hashing'], { fileHashing: false }],
    [['--file-hashing=false'], { fileHashing: false }],
    [['--file-hashing=true'], { fileHashing: true }],
    [['--no-interactive'], { interactive: false }],
    [['--interactive=false'], { interactive: false }],
    [['--no-interactive', '--interactive'], { interactive: true }],
    [['--ci'], { ci: true }],
    [['--ci=false'], { ci: false }],
    [['--no-zip'], { zip: false }],
    [
      ['--zip', '--debug', '--dry-run', '--list'],
      { zip: true, debug: true, dryRun: true, list: true },
    ],
    [['--dry-run=false'], { dryRun: false }],
    [['--dry-run', 'false'], { dryRun: false }],
    [['--interactive', 'false', '--ci', 'true'], { interactive: false, ci: true }],
    // 1 and 0 are true and false, as in --ci=$CI with CI=1, attached or not.
    [['--ci=1'], { ci: true }],
    [['--ci=0'], { ci: false }],
    [['--ci', '1'], { ci: true }],
    [['--ci', '0'], { ci: false }],
    [['--dry-run', '0', '--zip'], { dryRun: false, zip: true }],
    [['--zip', 'main'], { zip: true }],
    [['--debug=true'], { debug: true }],
    [['--dry-run', '--dry-run'], { dryRun: true }],
    [['--dryRun'], { dryRun: true }],
    [['--DRY-RUN'], { dryRun: true }],
    [['--dry-run', '--no-DRY-RUN'], { dryRun: false }],
    [['-b', 'a', '--no-Build-Script-Name'], { buildScriptName: false }],
    // meow counted each other spelling as a flag of its own; the spelling first used last wins.
    [['--build-script-name', 'a', '--build_script_name', 'b'], { buildScriptName: 'b' }],
    [
      ['--build_script_name', 'a', '--build-script-name', 'b', '--build_script_name', 'c'],
      { buildScriptName: 'b' },
    ],
    [['--no-LOG-LEVEL', '--log-level', 'debug'], { logLevel: 'debug' }],
    // An empty value is dropped at the very end of the arguments, and kept anywhere else.
    [['--project-token=', '-t', 'x'], { projectToken: ['', 'x'] }],
    [['--project-token=', '--', '-t', 'x'], { projectToken: [''] }],
    [['--externals=a', '--externals='], { externals: ['a'] }],
    [['--untraced=', '--no-untraced'], { untraced: ['', false] }],
    [['--playwright', '--cypress', '--vitest'], { playwright: true, cypress: true, vitest: true }],
    [['--skip-update-check'], { skipUpdateCheck: true }],

    // Nothing after -- is a flag.
    [['--', '--zip'], {}],
    [['--skip', '--', '--zip'], { skip: '' }],
  ])('reads %j', (argv, flags) => {
    expect(parseArguments(argv).flags).toEqual({ ...DEFAULTS, ...flags });
  });

  // A flag that requires a value: last with no value is refused; followed by another flag, it reads
  // empty and the other flag still counts; '' reads empty; a value reads as given. A repeatable
  // flag's empty value adds nothing at the end, as before. The CLI has no number flags.
  it.each<[string, string[], string[] | Record<string, unknown>]>([
    ['a string', ['--dry-run', '--branch-name'], ['--branch-name <branch>']],
    ['a string', ['--branch-name', '--dry-run'], { branchName: '', dryRun: true }],
    ['a string', ['--branch-name', ''], { branchName: '' }],
    ['a string', ['--branch-name', 'main'], { branchName: 'main' }],
    ['a string', ['--dry-run', '--build-script-name'], ['-b, --build-script-name <name>']],
    ['a string', ['-b'], ['-b, --build-script-name <name>']],
    ['a string', ['--build-script-name', '--dry-run'], { buildScriptName: '', dryRun: true }],
    ['a string', ['--build-script-name', ''], { buildScriptName: '' }],
    ['a string', ['--config-file'], ['-c, --config-file <path>']],
    ['a string', ['--log-level'], ['--log-level <level>']],
    ['an array', ['--only-story-files'], ['--only-story-files <filepath>']],
    ['an array', ['--untraced=a', '--untraced'], ['--untraced <filepath>']],
    // The token reads as unset, so --skip still skips when the CI secret is empty.
    ['an array', ['-t'], {}],
    ['an array', ['--skip', 'dependabot/**', '--project-token'], { skip: 'dependabot/**' }],
    ['an array', ['-t', '--dry-run'], { dryRun: true }],
    ['an array', ['--only-story-files', '--dry-run'], { dryRun: true }],
    ['an array', ['--only-story-files', ''], { onlyStoryFiles: [''] }],
    ['an array', ['--only-story-files', 'a.tsx'], { onlyStoryFiles: ['a.tsx'] }],
    ['an array', ['--project-token='], {}],
    // An optional value isn't missing: the bare flag means on.
    ['an optional value', ['--dry-run', '--only-changed'], { dryRun: true, onlyChanged: '' }],
    ['an optional value', ['--skip'], { skip: '' }],
    // After --, nothing is a flag.
    ['a string', ['--branch-name', '--', 'x'], { branchName: '' }],
  ])('reads %s flag in %j', (_, argv, expected) => {
    if (Array.isArray(expected)) {
      expect(refusal(() => parseArguments(argv))).toBe(`option '${expected[0]}' argument missing`);
    } else {
      expect(parseArguments(argv).flags).toMatchObject({ ...DEFAULTS, ...expected });
    }
  });

  // Unknown flags and true/false flags given another value are refused, naming only the flag:
  // the value, inline or attached, can be a secret.
  it.each<[string[], string]>([
    [['--onlychanged'], "unknown option '--onlychanged'\n(Did you mean --only-changed?)"],
    [['--only-chaged', '--untraced', 'src/**'], "unknown option '--only-chaged'"],
    [['--foo', 'bar', '--dry-run'], "unknown option '--foo'"],
    // A long flag after one that requires a value isn't its value, as when the variable is unset.
    [['--branch-name', '--no-such-flag'], "unknown option '--no-such-flag'"],
    [['--build-script-name', '--dryrun'], "unknown option '--dryrun'\n(Did you mean --dry-run?)"],
    [['-z', '--dry-run'], "unknown option '-z'"],
    [['--dry-run', '-z'], "unknown option '-z'"],
    [['--no-untraced=false'], "unknown option '--no-untraced'"],
    [['--no-log-level=silent'], "unknown option '--no-log-level'"],
    [['--no-dry-run=false'], "unknown option '--no-dry-run'"],
    [['-zc', 'cfg.json'], "unknown option '-z'"],
    [['-zyt=chpt_secret', '--dry-run'], "unknown option '-z'"],
    [['-Tchpt_secret'], "unknown option '-T'"],
    [['--projet-token=chpt_secret'], "unknown option '--projet-token'"],
    // Other spellings match only flags that can't be repeated, as in --DRY-RUN.
    [['--project_token', 'chpt_secret'], "unknown option '--project_token'"],
    [['--PROJECT-TOKEN', 'chpt_secret'], "unknown option '--PROJECT-TOKEN'"],
    [['--NO-FILE-HASHING'], "unknown option '--NO-FILE-HASHING'"],
    [['--noFileHashing'], "unknown option '--noFileHashing'"],
    // The option that holds --no-only-changed's branch can't be passed by its own name.
    [['--only-changed-off=main'], "unknown option '--only-changed-off'"],
    // Nor is it suggested.
    [['--only-changed-of'], "unknown option '--only-changed-of'\n(Did you mean --only-changed?)"],
    [['--dry-run=yes'], "option '--dry-run' takes only true or false"],
    [['--dry-run', '--dry-run=yes'], "option '--dry-run' takes only true or false"],
    [['--interactive=yes'], "option '--interactive' takes only true or false"],
    [['--ci=yes'], "option '--ci' takes only true or false"],
    [['--ci=True'], "option '--ci' takes only true or false"],
    [['--ci=01'], "option '--ci' takes only true or false"],
    [['--DRY-RUN=chpt_secret'], "option '--dry-run' takes only true or false"],
  ])('refuses %j', (argv, message) => {
    const refused = refusal(() => parseArguments(argv));
    expect(refused.startsWith(message)).toBe(true);
    expect(refused).not.toContain('chpt_secret');
  });

  // meow read each letter as a flag of its own, so these differ from main on purpose.
  it.each<[string[], Record<string, unknown>]>([
    [['-tchpt_abc'], { projectToken: ['chpt_abc'] }],
    [['-ddist'], { storybookBuildDir: ['dist'] }],
    [['-oout'], { outputDir: ['out'] }],
    [['-tc', 'x.json'], { projectToken: ['c'] }],
  ])('reads the rest of %j as the value of a letter that requires one', (argv, flags) => {
    expect(parseArguments(argv).flags).toMatchObject({ ...DEFAULTS, ...flags });
  });

  it.each([
    [['--skip', '--skip']],
    [['--only-changed', '--only-changed=main']],
    [['--log-prefix', 'a', '--log-prefix', 'b']],
    [['--build-script-name', 'a', '-b', 'b']],
    [['--branch-name', 'foo', '--no-branch-name']],
    [['--no-only-changed', '--no-only-changed=main']],
    [['--no-only-changed=main', '--no-only-changed', 'dev']],
    [['--no-onlyChanged=main', '--no-onlyChanged=dev']],
    [['--no-onlyChanged=main', '--no-only-changed']],
    [['--no-ONLY-CHANGED', '--no-only-changed=main']],
    [['--only-changed', '--no-only-changed=true']],
    [['--no-only-changed=false', '--only-changed=main']],
  ])('lets a single-value flag be set only once: %j', (argv) => {
    expect(refusal(() => parseArguments(argv))).toMatch(
      /^The flag --[A-Za-z-]+ can only be set once\.$/
    );
    // The option that holds --no-only-changed's branch is internal; errors never name it.
    expect(() => parseArguments(argv)).not.toThrow(/only-changed-off/);
  });

  // The front end reads a repeated flag the same way, so it warns about nothing else first.
  it('reads two branch forms of --no-only-changed as repeated before parsing', () => {
    const argv = ['--no-only-changed=main', '--no-only-changed', 'dev'];
    expect(adaptArgv(createDoctorCommand(), argv).repeated).toBeDefined();
  });

  it.each([
    [['--log-level', 'loud']],
    [['--log-level=nope']],
    [['--no-log-level']],
    [['--no-LOG-LEVEL']],
    [['--log-prefix', '--no-log-level']],
  ])('rejects a --log-level that is not one of the levels: %j', (argv) => {
    expect(refusal(() => parseArguments(argv))).toMatch(/silent.*error.*warn.*info.*debug/);
  });
});

// doctor's own flags; the rest of its arguments are the main command's, read as above. doctor
// reads its booleans only as true or not, so unset reads as false.
const doctorFlags = (argv: string[]) => {
  const { project, fix, yes, apply, buildStorybook } = parseCommand(
    createDoctorCommand(),
    argv
  ).flags;
  return { project, fix: !!fix, yes: !!yes, apply, buildStorybook: !!buildStorybook };
};

describe('doctor', () => {
  // The branch after --no-only-changed is its value wherever it's read, help and warnings included,
  // and stays in its place, so a flag before it keeps its empty value.
  it.each<[string[], string | undefined, string | undefined]>([
    [['--no-only-changed', 'help'], 'help', undefined],
    [['--no-only-changed='], '', undefined],
    [['--no-only-changed', 'main', '--fix'], 'main', undefined],
    [['--no-ONLY-CHANGED', 'main'], 'main', undefined],
    [['--project', '--no-only-changed=main', 'dir'], 'main', ''],
    [['--project', '--no-only-changed', 'main', 'dir'], 'main', ''],
  ])('reads %j with the branch for --no-only-changed', (argv, branch, project) => {
    const command = createDoctorCommand();
    expect(adaptArgv(command, argv)).toMatchObject({ help: false, unknown: [] });
    const { flags, input } = parseMainCommand(createDoctorCommand(), argv);
    expect([flags.noOnlyChanged, flags.project, flags.onlyChangedOff]).toEqual([
      branch,
      project,
      undefined,
    ]);
    // Only a word after the branch is left over.
    expect(input).toEqual(argv.at(-1) === 'dir' ? ['dir'] : []);
  });

  it.each<[string[], Record<string, unknown>]>([
    [[], { apply: [] }],
    [['--build-storybook'], { buildStorybook: true, apply: [] }],
    [['--buildStorybook'], { buildStorybook: true, apply: [] }],
    [['--no-build-storybook'], { buildStorybook: false, apply: [] }],
    [['--build-storybook=false'], { buildStorybook: false, apply: [] }],
    [['--PROJECT', 'ui'], { project: 'ui', apply: [] }],
    [
      ['--project', 'ui', '--fix', '-y', '--apply', 'a.fix', '--apply=b.fix', '--build-storybook'],
      { project: 'ui', fix: true, yes: true, apply: ['a.fix', 'b.fix'], buildStorybook: true },
    ],
  ])('reads %j', (argv, flags) => {
    expect(doctorFlags(argv)).toEqual({
      project: undefined,
      fix: false,
      yes: false,
      buildStorybook: false,
      ...flags,
    });
  });

  // doctor's own flags that take no value match only by their own name, as in meow.
  it.each([
    [['--build-storybook=yes'], "option '--build-storybook' takes only true or false"],
    [['--BUILD-STORYBOOK'], "unknown option '--BUILD-STORYBOOK'"],
    [['--Fix'], "unknown option '--Fix'\n(Did you mean --fix?)"],
    [['--project'], "option '--project <dir>' argument missing"],
  ])('refuses %j', (argv, message) => {
    expect(refusal(() => parseMainCommand(createDoctorCommand(), argv))).toBe(message);
  });
});

describe('trace', () => {
  it.each<[string[], Record<string, unknown>]>([
    [['--stats-file', 'x.json'], { statsFile: 'x.json' }],
    // A bare flag with a default keeps it when another flag follows, as meow read it.
    [
      ['--stats-file', '--mode', 'compact'],
      { statsFile: 'storybook-static/preview-stats.json', mode: 'compact' },
    ],
    [['--stats-file='], { statsFile: '' }],
  ])('reads %j', (argv, flags) => {
    expect(parseCommand(createTraceCommand(), argv).flags).toMatchObject(flags);
  });

  // A flag with a default is still missing its value at the end; it doesn't fall back.
  it('refuses a bare --stats-file at the end', () => {
    expect(refusal(() => parseCommand(createTraceCommand(), ['--stats-file']))).toBe(
      "option '-s, --stats-file <filepath>' argument missing"
    );
  });
});
