/**
 * The options a build resolves from each CLI flag, through `run()` as `chromatic` calls it. Each
 * case compares every option, so a flag that changes another option by accident fails too.
 */
import { describe, expect, it, vi } from 'vitest';

import { CLI_DEFAULTS, resolveThroughRun } from './runOptions';

vi.mock('../../renderer/steps', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../renderer/steps')>()),
  runSteps: vi.fn(),
}));
vi.mock('../../lib/checkForUpdates', () => ({ default: vi.fn() }));

const variables = { CHROMATIC_PROJECT_TOKEN: 'chpt_env' };

const options = async (argv: string[]) => {
  const { options: resolved, errors } = await resolveThroughRun({ argv, variables });
  expect(errors).toEqual([]);
  return resolved;
};

describe('nothing set', () => {
  it('resolves the defaults', async () => {
    expect(await options([])).toEqual({ ...CLI_DEFAULTS, originalArgv: [] });
  });
});

const DIAGNOSTICS = 'chromatic-diagnostics.json';
// E2E builds log to their own file and look for no build script.
const E2E = (key: string) => ({
  [key]: true,
  storybookLogFile: 'build-archive.log',
  buildScriptName: undefined,
});

describe.each<[string, [string[], Record<string, unknown>][]]>([
  [
    'Project',
    [
      [['-t', 'chpt_flag'], { projectToken: 'chpt_flag' }],
      [['--project-token', 'chpt_a', '--project-token', 'chpt_b'], { projectToken: 'chpt_b' }],
    ],
  ],
  [
    'Building Storybook',
    [
      [['-b', 'build:sb'], { buildScriptName: 'build:sb' }],
      [
        ['--build-command', 'nx sb', '-o', 'out'],
        { buildCommand: 'nx sb', outputDir: 'out', buildScriptName: undefined },
      ],
      [['-o', 'first', '-o', 'last'], { outputDir: 'last' }],
      [['-d', 'one', '-d', 'two'], { storybookBuildDir: 'two', buildScriptName: undefined }],
    ],
  ],
  [
    'Vitest, Playwright and Cypress',
    [
      [['--vitest'], E2E('vitest')],
      [['--playwright'], E2E('playwright')],
      [['--cypress'], E2E('cypress')],
    ],
  ],
  [
    'TurboSnap',
    [
      [['--only-changed'], { onlyChanged: true }],
      [['--only-changed', 'ma*'], { onlyChanged: 'ma*' }],
      [['--only-changed=true'], { onlyChanged: true }],
      [['--only-changed=false'], { onlyChanged: false }],
      [['--no-only-changed'], { onlyChanged: false }],
      [['--no-only-changed', 'release/*'], { noOnlyChanged: 'release/*' }],
      [['--no-only-changed='], { onlyChanged: false }],
      [['--no-only-changed=true'], { onlyChanged: false }],
      [['--no-only-changed=false'], { onlyChanged: true }],
      [['--externals', 'a.css', '--externals', 'b.css'], { externals: ['a.css', 'b.css'] }],
      [['--untraced', 'package.json'], { untraced: ['package.json'] }],
      [['--storybook-base-dir', 'packages/ui'], { storybookBaseDir: 'packages/ui' }],
      [['--storybook-config-dir', 'sb'], { storybookConfigDir: 'sb' }],
      [['--trace-changed'], { traceChanged: true }],
      [['--trace-changed', 'expanded'], { traceChanged: 'expanded' }],
    ],
  ],
  [
    'Branches and CI',
    [
      [['--auto-accept-changes'], { autoAcceptChanges: true }],
      [['--auto-accept-changes', 'ma*'], { autoAcceptChanges: 'ma*' }],
      [['--exit-zero-on-changes'], { exitZeroOnChanges: true }],
      [['--exit-zero-on-changes', 'ma*'], { exitZeroOnChanges: 'ma*' }],
      [['--exit-zero-on-changes=true'], { exitZeroOnChanges: 'true' }],
      [['--exit-once-uploaded'], { exitOnceUploaded: true }],
      [['--exit-once-uploaded', 'ma*'], { exitOnceUploaded: 'ma*' }],
      [['--skip'], { skip: true }],
      [['--skip', 'ma*'], { skip: 'ma*' }],
      [['--force-rebuild'], { forceRebuild: true }],
      [['--force-rebuild', 'ma*'], { forceRebuild: 'ma*' }],
      [['--ci'], { fromCI: true }],
      [['--branch-name', 'feat'], { branchName: 'feat' }],
      [['--branch-name', 'fork:feat'], { branchName: 'feat', ownerName: 'fork' }],
      [
        ['--repository-slug', 'my-org/my-app'],
        { repositorySlug: 'my-org/my-app', ownerName: 'my-org' },
      ],
      [['--patch-build', 'feat...main'], { patchHeadRef: 'feat', patchBaseRef: 'main' }],
      [['--ignore-last-build-on-branch', 'feat'], { ignoreLastBuildOnBranch: 'feat' }],
    ],
  ],
  [
    'Selecting stories',
    [
      [['--only-story-files', 'a.stories.tsx'], { onlyStoryFiles: ['a.stories.tsx'] }],
      [['--only-story-names', 'Path/Story'], { onlyStoryNames: ['Path/Story'] }],
      [['--list'], { list: true }],
    ],
  ],
  [
    'Upload',
    [
      [['--zip'], { zip: true }],
      [['--no-file-hashing'], { fileHashing: false }],
      [['--upload-metadata'], { uploadMetadata: true, diagnosticsFile: DIAGNOSTICS }],
      [['--no-upload-metadata'], { uploadMetadata: false }],
      [['--skip-update-check'], { skipUpdateCheck: true }],
    ],
  ],
  [
    'Output and debugging',
    [
      [['--dry-run'], { dryRun: true }],
      [
        ['--debug'],
        {
          debug: true,
          diagnosticsFile: DIAGNOSTICS,
          persistLogFile: true,
          persistDiagnosticsFile: true,
        },
      ],
      // The logger reads these flags; the options never carry them.
      [['--log-level', 'warn'], {}],
      [['--log-prefix', 'ci'], {}],
      [['--log-file'], { logFile: 'chromatic.log', persistLogFile: true }],
      [['--log-file', 'my.log'], { logFile: 'my.log', persistLogFile: true }],
      [['--no-log-file'], { logFile: false }],
      [['--diagnostics-file'], { diagnosticsFile: DIAGNOSTICS, persistDiagnosticsFile: true }],
      [
        ['--diagnostics-file', 'd.json'],
        { diagnosticsFile: 'd.json', persistDiagnosticsFile: true },
      ],
      [['--no-diagnostics-file'], {}],
      // --debug writes the diagnostics file anyway (CAP-6291).
      [
        ['--debug', '--no-diagnostics-file'],
        {
          debug: true,
          diagnosticsFile: DIAGNOSTICS,
          persistLogFile: true,
          persistDiagnosticsFile: true,
        },
      ],
      // So does --upload-metadata (CAP-6291).
      [
        ['--upload-metadata', '--no-diagnostics-file'],
        { uploadMetadata: true, diagnosticsFile: DIAGNOSTICS },
      ],
      [['--storybook-log-file'], { storybookLogFile: 'build-storybook.log' }],
      [['--storybook-log-file', 'sb.log'], { storybookLogFile: 'sb.log' }],
      [['--no-storybook-log-file'], { storybookLogFile: false }],
      [['--junit-report'], { junitReport: 'chromatic-build-{buildNumber}.xml' }],
      [['--junit-report', 'r.xml'], { junitReport: 'r.xml' }],
      [['--no-interactive'], {}],
    ],
  ],
])('%s flags', (_, cases) => {
  it.each(cases)('%j', async (argv, changed) => {
    expect(await options(argv)).toEqual({ ...CLI_DEFAULTS, ...changed, originalArgv: argv });
  });
});

describe("the logger's flags", () => {
  it('sets the log level from --log-level', async () => {
    const { ctx, output } = await resolveThroughRun({ argv: ['--log-level', 'warn'], variables });
    expect(ctx?.log.getLevel()).toBe('warn');
    expect(output).toEqual([]);
  });

  it('prefixes every message with --log-prefix and --no-interactive', async () => {
    const argv = ['--log-prefix', 'my-prefix', '--no-interactive'];
    const { output } = await resolveThroughRun({ argv, variables });
    expect(output.length).toBeGreaterThan(0);
    for (const message of output) expect(message).toMatch(/^my-prefix /);
  });

  // Without --no-interactive the logger takes the parser's interactive default (CAP-6294).
  it('prints no prefix for --log-prefix alone, without a terminal', async () => {
    const argv = ['--log-prefix', 'my-prefix'];
    const { output } = await resolveThroughRun({ argv, variables });
    expect(output[0]).toMatch(/^Chromatic CLI v/);
  });
});

describe('spellings', () => {
  it.each([['--onlyChanged'], ['--ONLY-CHANGED'], ['--only_changed']])(
    '%s is --only-changed',
    async (flag) => {
      expect(await options([flag])).toMatchObject({ onlyChanged: true });
    }
  );
});

// Flipped by option registry 5i (CAP-6284), which reads this text as true. The readers take it as
// a glob, which matches only a branch named "true"; the tasks' and the pre-auth check's pins show
// it doesn't match main.
describe('known quirk (5i, CAP-6284): "=true" stays the text "true"', () => {
  it.each([
    ['--skip=true', 'skip'],
    ['--auto-accept-changes=true', 'autoAcceptChanges'],
    ['--exit-once-uploaded=true', 'exitOnceUploaded'],
    ['--force-rebuild=true', 'forceRebuild'],
  ])('%s', async (flag, key) => {
    expect(await options([flag])).toEqual({ ...CLI_DEFAULTS, [key]: 'true', originalArgv: [flag] });
  });
});
