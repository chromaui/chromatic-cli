import { describe, expect, it } from 'vitest';

import { createDoctorCommand, createTraceCommand } from '../../bin-src/commands';
import parseArguments, { parseMainCommand } from './parseArguments';
import { adaptArgv, declaredFlags, parseCommand } from './parseCommand';

// What every parse returns for flags that aren't set.
const DEFAULTS = {
  projectToken: [],
  outputDir: [],
  storybookBuildDir: [],
  externals: [],
  onlyStoryFiles: [],
  onlyStoryNames: [],
  untraced: [],
  fileHashing: true,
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
    [['-t'], {}],
    [['-t', '--dry-run'], { dryRun: true }],

    // TurboSnap: a bare optional value reads as '', which getOptions takes as "on".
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
    [['--untraced=a', '--untraced'], { untraced: ['a'] }],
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
    [['--branch-name'], { branchName: '' }],
    [['--branch-name', '--dry-run'], { branchName: '', dryRun: true }],
    [['--repository-slug', 'owner/repo'], { repositorySlug: 'owner/repo' }],
    [['--patch-build', 'head...base'], { patchBuild: 'head...base' }],
    [['--ignore-last-build-on-branch', 'feature/*'], { ignoreLastBuildOnBranch: 'feature/*' }],
    [['--only-story-files', 'src/**/*.stories.tsx'], { onlyStoryFiles: ['src/**/*.stories.tsx'] }],
    [['--only-story-names', 'Path/To/Story'], { onlyStoryNames: ['Path/To/Story'] }],

    // Building Storybook.
    [['-b'], { buildScriptName: '' }],
    [['-b', 'build:sb'], { buildScriptName: 'build:sb' }],
    [['-b', '-t', 'x'], { buildScriptName: '', projectToken: ['x'] }],
    [['-bt', 'x'], { buildScriptName: '', projectToken: ['x'] }],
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

    // Booleans, negated, with =true|false, repeated, and in other spellings.
    [['--upload-metadata'], { uploadMetadata: true }],
    [['--no-upload-metadata'], { uploadMetadata: false }],
    [['--no-file-hashing'], { fileHashing: false }],
    [['--file-hashing=false'], { fileHashing: false }],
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
    // Any other value reads as false, in the order given.
    [['--dry-run', '--dry-run=yes'], { dryRun: false }],
    [['--dry-run=yes', '--dry-run'], { dryRun: true }],
    [['--interactive=yes'], { interactive: false }],
    [['--ci=1'], { ci: false }],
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
    [
      ['--skip-update-check', '--preserve-missing'],
      { skipUpdateCheck: true, preserveMissing: true },
    ],

    // Nothing after -- is a flag.
    [['--', '--zip'], {}],
    [['--skip', '--', '--zip'], { skip: '' }],
  ])('reads %j', (argv, flags) => {
    expect(parseArguments(argv).flags).toEqual({ ...DEFAULTS, ...flags });
  });

  // Unknown flags and words are ignored: the flags the CLI reads are the same as without them.
  it.each<[string[], Record<string, unknown>]>([
    [['pos'], {}],
    [['help'], {}],
    [['trce', '--dry-run'], { dryRun: true }],
    [['--onlychanged'], {}],
    [['--only-chaged', '--untraced-files', 'src/**', '--exit-zero-on-change'], {}],
    [['--foo', 'bar', '--dry-run'], { dryRun: true }],
    [['-z', '--dry-run'], { dryRun: true }],
    [['--no-untraced=false'], {}],
    [['--no-log-level=silent'], {}],
    [['--no-dry-run=false', '--no-branch-name=x'], {}],
    [['--no-externals=true', '--externals', 'a'], { externals: ['a'] }],
    [['-zc', 'cfg.json'], { configFile: 'cfg.json' }],
    [['-zyt=chpt_x', '--dry-run'], { projectToken: ['chpt_x'], dryRun: true }],
    // Other spellings match only flags that can't be repeated, as in --DRY-RUN.
    [['--project_token', 'x'], {}],
    [['--PROJECT-TOKEN', 'x'], {}],
    [['--project-Token', 'x'], {}],
    [['--storybook_build_dir', 'd', '--only_story_files', 'x'], {}],
    [['--NO-FILE-HASHING', '--FILE-HASHING=false'], {}],
    [['--noFileHashing', '--NO_FILE_HASHING'], {}],
    [['--project-token='], {}],
    [['-t=', '--dry-run'], { dryRun: true }],
  ])('ignores the unknown in %j', (argv, flags) => {
    expect(parseArguments(argv).flags).toMatchObject({ ...DEFAULTS, ...flags });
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
    [['-Tchpt_secret']],
    [['--no-only-changed', '--no-only-changed=main']],
    [['--no-only-changed=main', '--no-only-changed', 'dev']],
    [['--no-onlyChanged=main', '--no-onlyChanged=dev']],
    [['--no-onlyChanged=main', '--no-only-changed']],
    [['--no-ONLY-CHANGED', '--no-only-changed=main']],
    [['--only-changed', '--no-only-changed=true']],
    [['--no-only-changed=false', '--only-changed=main']],
  ])('lets a single-value flag be set only once: %j', (argv) => {
    expect(() => parseArguments(argv)).toThrow(/^The flag --[A-Za-z-]+ can only be set once\.$/);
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
    [['--log-level']],
    [['--no-log-level']],
    [['--no-LOG-LEVEL']],
    [['--log-prefix', '--no-log-level']],
  ])('rejects a --log-level that is not one of the levels: %j', (argv) => {
    expect(() => parseArguments(argv)).toThrow(/silent.*error.*warn.*info.*debug/);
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
    [['--only-changed-off=main'], undefined, undefined],
  ])('reads %j with the branch for --no-only-changed', (argv, branch, project) => {
    const command = createDoctorCommand();
    expect(declaredFlags(command)).not.toContain('--only-changed-off');
    expect(adaptArgv(command, argv)).toMatchObject({
      help: false,
      unknown: branch === undefined ? ['--only-changed-off'] : [],
    });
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
    [['--build-storybook=yes'], { buildStorybook: false, apply: [] }],
    // doctor's own flags that take no value match only by their own name, as in meow.
    [['--BUILD-STORYBOOK', '--build_storybook', '--YES', '--Fix'], { apply: [] }],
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
});

describe('trace', () => {
  // A bare flag with a default keeps it, as meow read it; it doesn't read as empty.
  it.each<[string[], Record<string, unknown>]>([
    [['--stats-file'], { statsFile: 'storybook-static/preview-stats.json' }],
    [['--stats-file', 'x.json'], { statsFile: 'x.json' }],
    [['--stats-file='], { statsFile: '' }],
  ])('reads %j', (argv, flags) => {
    expect(parseCommand(createTraceCommand(), argv).flags).toMatchObject(flags);
  });
});
