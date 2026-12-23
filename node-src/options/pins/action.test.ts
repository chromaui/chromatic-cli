/**
 * The options a build resolves from each GitHub Action input: the Action's own input reading in
 * `action-src/main.ts`, then `run()`. The stubs stand in for GitHub (the inputs, the event and the
 * job's result), Sentry, the build's steps and the update check. Option registry 5e-2 replaces the
 * input reading, so it changes `resolveThroughAction`, not the expectations.
 */
import { describe, expect, it, vi } from 'vitest';

import { DISAGREEMENTS } from './disagreements';
import { CLI_DEFAULTS, makeProject, type Project } from './runOptions';

const mocks = vi.hoisted(() => ({
  inputs: {},
  context: { eventName: 'push', payload: {} as Record<string, any>, sha: '', ref: '' },
  failed: [] as string[],
  warnings: [] as string[],
}));

vi.mock('@actions/core', () => ({
  error: vi.fn(),
  getInput: (name: string) => mocks.inputs[name] ?? '',
  getMultilineInput: (name: string) => (mocks.inputs[name] ?? '').split('\n').filter(Boolean),
  setFailed: (message: string) => mocks.failed.push(message),
  setOutput: vi.fn(),
  warning: (message: string) => mocks.warnings.push(message),
}));
vi.mock('@actions/github', () => ({ context: mocks.context }));
vi.mock('../../errorMonitoring', () => ({}));
vi.mock('../../lib/installedPackages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/installedPackages')>()),
  allowPnpRuntime: vi.fn(),
}));
vi.mock('../../renderer/steps', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../renderer/steps')>()),
  runSteps: vi.fn(),
}));
vi.mock('../../lib/checkForUpdates', () => ({ default: vi.fn() }));

const TOKEN = { projectToken: 'chpt_input' };

const PUSH = {
  eventName: 'push',
  payload: { ref: 'refs/heads/main', after: 'abc', repository: { full_name: 'my-org/my-app' } },
};
const PULL_REQUEST = {
  eventName: 'pull_request',
  sha: 'merge',
  payload: {
    pull_request: { head: { sha: 'head', ref: 'feat', repo: { full_name: 'fork/app' } } },
  },
};
const MERGE_QUEUE = {
  eventName: 'merge_group',
  payload: {
    merge_group: { head_sha: 'abc', head_ref: 'gh-readonly-queue/main/pr-1' },
    repository: { full_name: 'my-org/my-app' },
  },
};

/** What a build in the Action resolves with only the project token set, on a push. */
const ACTION_DEFAULTS = {
  ...CLI_DEFAULTS,
  originalArgv: [],
  projectToken: 'chpt_input',
  // GitHub sets CI.
  fromCI: true,
  inAction: true,
  // Warns at the first step when exitZeroOnChanges is true in a merge queue.
  experimental_onTaskStart: expect.any(Function),
  // The Action's own fallbacks, in place of the CLI's.
  exitZeroOnChanges: true,
  fileHashing: true,
  skipUpdateCheck: false,
  zip: false,
};

/**
 * Runs the Action with these inputs, in a project as `makeProject` makes it, and returns what
 * `run()` resolved before its first step.
 *
 * @param inputs The Action's inputs, as a workflow's `with:` sets them.
 * @param project The project, the event that started the workflow, and the input naming the
 * project's directory.
 * @param project.event The event, such as a push.
 * @param project.directoryInput The input that names the project's directory.
 *
 * @returns The options, the run's context, the `CHROMATIC_*` variables the build reads, what the run
 * printed, what the Action reported as failed, and the warnings it annotated.
 */
async function resolveThroughAction(
  inputs: Record<string, string>,
  {
    event = PUSH,
    directoryInput = 'workingDir',
    ...project
  }: Project & { event?: Record<string, unknown>; directoryInput?: string } = {}
) {
  // A runner sets GITHUB_EVENT_NAME to the event that `context.eventName` reads.
  const { directory, seen, output, cleanup } = await makeProject({
    ...project,
    variables: { CI: 'true', GITHUB_EVENT_NAME: String(event.eventName), ...project.variables },
  });
  const previous = process.cwd();
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
  Object.assign(mocks.context, { sha: 'abc', ref: 'refs/heads/main' }, event);
  mocks.inputs = { [directoryInput]: directory, ...inputs };
  mocks.failed = [];
  mocks.warnings = [];
  try {
    await import('../../../action-src/main');
    await vi.waitFor(() => expect(exit).toHaveBeenCalled());
    const { ctx, variables } = seen;
    // The build's steps are stubbed, so call the callback for two steps as the engine does.
    for (const _ of [1, 2]) if (ctx) ctx.options.experimental_onTaskStart?.({ ...ctx });
    const { failed, warnings } = mocks;
    return { options: ctx?.options, ctx, variables, output, failed, warnings };
  } finally {
    process.chdir(previous);
    exit.mockRestore();
    cleanup();
  }
}

describe('nothing set but the project token', () => {
  it('resolves the defaults', async () => {
    const { options } = await resolveThroughAction(TOKEN);
    expect(options).toEqual(ACTION_DEFAULTS);
  });

  it('turns exitZeroOnChanges off in a merge queue', async () => {
    const { options } = await resolveThroughAction(TOKEN, { event: MERGE_QUEUE });
    expect(options).toEqual({ ...ACTION_DEFAULTS, exitZeroOnChanges: false });
  });
});

const E2E = (key: string) => ({
  [key]: true,
  storybookLogFile: 'build-archive.log',
  buildScriptName: undefined,
});
const DIAGNOSTICS = 'chromatic-diagnostics.json';

describe('inputs', () => {
  it.each<[Record<string, string>, Record<string, unknown>]>([
    [{ autoAcceptChanges: 'true' }, { autoAcceptChanges: true }],
    [{ autoAcceptChanges: 'ma*' }, { autoAcceptChanges: 'ma*' }],
    [{ branchName: 'feat' }, { branchName: 'feat' }],
    [{ branchName: 'fork:feat' }, { branchName: 'feat', ownerName: 'fork' }],
    [{ buildScriptName: 'build:sb' }, { buildScriptName: 'build:sb' }],
    [
      { buildCommand: 'nx sb', outputDir: 'out' },
      { buildCommand: 'nx sb', outputDir: 'out', buildScriptName: undefined },
    ],
    [{ cypress: 'true' }, E2E('cypress')],
    [{ playwright: 'true' }, E2E('playwright')],
    [{ vitest: 'true' }, E2E('vitest')],
    [
      { debug: 'true' },
      {
        debug: true,
        diagnosticsFile: DIAGNOSTICS,
        persistLogFile: true,
        persistDiagnosticsFile: true,
      },
    ],
    [{ diagnosticsFile: 'true' }, { diagnosticsFile: DIAGNOSTICS, persistDiagnosticsFile: true }],
    [{ diagnosticsFile: 'd.json' }, { diagnosticsFile: 'd.json', persistDiagnosticsFile: true }],
    [{ dryRun: 'true' }, { dryRun: true }],
    [{ exitOnceUploaded: 'true' }, { exitOnceUploaded: true }],
    [{ exitZeroOnChanges: 'false' }, { exitZeroOnChanges: false }],
    [{ exitZeroOnChanges: 'ma*' }, { exitZeroOnChanges: 'ma*' }],
    [{ externals: 'a.css\nb.css' }, { externals: ['a.css', 'b.css'] }],
    [{ fileHashing: 'false' }, { fileHashing: false }],
    [{ forceRebuild: 'true' }, { forceRebuild: true }],
    [{ ignoreLastBuildOnBranch: 'feat' }, { ignoreLastBuildOnBranch: 'feat' }],
    [{ junitReport: 'true' }, { junitReport: true }],
    [{ junitReport: 'r.xml' }, { junitReport: 'r.xml' }],
    [{ logFile: 'my.log' }, { logFile: 'my.log', persistLogFile: true }],
    [{ logFile: 'false' }, { logFile: false }],
    [{ onlyChanged: 'true' }, { onlyChanged: true }],
    [{ onlyChanged: 'ma*' }, { onlyChanged: 'ma*' }],
    [{ onlyChanged: 'false' }, { onlyChanged: false }],
    [{ onlyStoryFiles: 'a.stories.tsx' }, { onlyStoryFiles: ['a.stories.tsx'] }],
    [{ onlyStoryNames: 'Path/Story' }, { onlyStoryNames: ['Path/Story'] }],
    [{ outputDir: 'out' }, { outputDir: 'out' }],
    // Inputs are parsed as JSON, so this one is a number (CAP-6293).
    [{ outputDir: '2024' }, { outputDir: 2024 }],
    [{ projectToken: 'chpt_other' }, { projectToken: 'chpt_other' }],
    [{ repositorySlug: 'my-org/my-app' }, { repositorySlug: 'my-org/my-app', ownerName: 'my-org' }],
    [{ skip: 'true' }, { skip: true }],
    [{ skip: 'ma*' }, { skip: 'ma*' }],
    [{ skipUpdateCheck: 'true' }, { skipUpdateCheck: true }],
    [{ storybookBaseDir: 'packages/ui' }, { storybookBaseDir: 'packages/ui' }],
    [{ storybookBuildDir: 'sb' }, { storybookBuildDir: 'sb', buildScriptName: undefined }],
    [{ storybookConfigDir: 'sb' }, { storybookConfigDir: 'sb' }],
    [{ storybookLogFile: 'sb.log' }, { storybookLogFile: 'sb.log' }],
    [{ traceChanged: 'true' }, { traceChanged: true }],
    [{ traceChanged: 'expanded' }, { traceChanged: 'expanded' }],
    [{ untraced: 'package.json' }, { untraced: ['package.json'] }],
    [{ uploadMetadata: 'true' }, { uploadMetadata: true, diagnosticsFile: DIAGNOSTICS }],
    [{ zip: 'true' }, { zip: true }],
  ])('%j', async (inputs, changed) => {
    const { options, failed } = await resolveThroughAction({ ...TOKEN, ...inputs });
    expect(failed).toEqual([]);
    expect(options).toEqual({ ...ACTION_DEFAULTS, ...changed });
  });

  it('fails the run when branchName is a number (CAP-6293)', async () => {
    const { options, failed } = await resolveThroughAction({ ...TOKEN, branchName: '123' });
    expect(options).toBeUndefined();
    expect(failed).toEqual(['non-zero exit code']);
  });

  it('reads configFile to find the config file', async () => {
    const { options } = await resolveThroughAction(
      { ...TOKEN, configFile: 'other.json' },
      { config: { onlyChanged: 'ma*' }, configName: 'other.json' }
    );
    expect(options).toEqual({ ...ACTION_DEFAULTS, onlyChanged: 'ma*', configFile: 'other.json' });
  });

  it('reads workingDirectory, which action.yml does not declare, as workingDir', async () => {
    const { options } = await resolveThroughAction(TOKEN, {
      config: { onlyChanged: 'ma*' },
      directoryInput: 'workingDirectory',
    });
    expect(options).toMatchObject({ onlyChanged: 'ma*', configFile: 'chromatic.config.json' });
  });
});

describe("the logger's inputs", () => {
  it('sets the log level from logLevel', async () => {
    const { ctx, output } = await resolveThroughAction({ ...TOKEN, logLevel: 'warn' });
    expect(ctx?.log.getLevel()).toBe('warn');
    expect(output).toEqual([]);
  });

  it('prefixes every message with logPrefix', async () => {
    const { output } = await resolveThroughAction({ ...TOKEN, logPrefix: 'my-prefix' });
    // Each message starts with it; the lines after a message's first are indented instead.
    expect(output.length).toBeGreaterThan(0);
    for (const message of output) expect(message).toMatch(/^my-prefix /);
  });
});

describe("the build's commit, branch and slug", () => {
  const SET = { CHROMATIC_ACTION: 'true' };
  it.each<[string, Record<string, string>, Record<string, unknown>, Record<string, string>]>([
    [
      'a push',
      {},
      PUSH,
      { CHROMATIC_SHA: 'abc', CHROMATIC_BRANCH: 'main', CHROMATIC_SLUG: 'my-org/my-app' },
    ],
    ['chromaticSha', { chromaticSha: 'def' }, PUSH, { CHROMATIC_SHA: 'def' }],
    ['branchName', { branchName: 'feat' }, PUSH, { CHROMATIC_BRANCH: 'feat' }],
    ['repositorySlug', { repositorySlug: 'other/app' }, PUSH, { CHROMATIC_SLUG: 'other/app' }],
    [
      'a pull request',
      {},
      PULL_REQUEST,
      {
        CHROMATIC_SHA: 'head',
        CHROMATIC_BRANCH: 'feat',
        CHROMATIC_SLUG: 'fork/app',
        CHROMATIC_PULL_REQUEST_SHA: 'merge',
      },
    ],
    [
      'a merge queue',
      {},
      MERGE_QUEUE,
      { CHROMATIC_SHA: 'abc', CHROMATIC_BRANCH: 'gh-readonly-queue/main/pr-1' },
    ],
  ])('from %s', async (_, inputs, event, expected) => {
    const { variables } = await resolveThroughAction({ ...TOKEN, ...inputs }, { event });
    expect(variables).toMatchObject({ ...SET, ...expected });
  });
});

describe('an input beats the config file', () => {
  it.each(DISAGREEMENTS.map((row) => [row.key, row] as const))('%s', async (key, row) => {
    const [text, value] = row.input;
    const config = { [key]: row.config, ...row.with };
    const { options } = await resolveThroughAction({ ...TOKEN, [key]: text }, { config });
    expect(options?.[key]).toEqual(value);
  });

  it('reads a config key the Action has no default for', async () => {
    const { options } = await resolveThroughAction(TOKEN, { config: { onlyChanged: 'ma*' } });
    expect(options).toMatchObject({ onlyChanged: 'ma*' });
  });
});

describe('the config file beats the Action defaults', () => {
  const config = { zip: true, skipUpdateCheck: true, fileHashing: false, exitZeroOnChanges: false };

  it('reads zip, skipUpdateCheck, fileHashing and exitZeroOnChanges', async () => {
    const { options } = await resolveThroughAction(TOKEN, { config });
    expect(options).toEqual({ ...ACTION_DEFAULTS, ...config, configFile: 'chromatic.config.json' });
  });

  it('reads an exitZeroOnChanges glob in a merge queue', async () => {
    const { options } = await resolveThroughAction(TOKEN, {
      config: { exitZeroOnChanges: 'gh-readonly-queue/**' },
      event: MERGE_QUEUE,
    });
    expect(options).toMatchObject({ exitZeroOnChanges: 'gh-readonly-queue/**' });
  });
});

describe('the merge queue warning', () => {
  const WARNING =
    '`exitZeroOnChanges` is set to `true`, but you are running in a GitHub merge queue. Changes will not cause this build to fail. Consider removing this flag for merge queue runs to catch unexpected changes.';

  it.each<[string, Record<string, string>, Record<string, unknown> | undefined, string[]]>([
    ['the input sets it', { exitZeroOnChanges: 'true' }, undefined, [WARNING]],
    ['the config file sets it', {}, { exitZeroOnChanges: true }, [WARNING]],
    ['the config file sets it as text', {}, { exitZeroOnChanges: 'true' }, [WARNING]],
    [
      'the input beats the config file',
      { exitZeroOnChanges: 'false' },
      { exitZeroOnChanges: true },
      [],
    ],
    ['a glob sets it', {}, { exitZeroOnChanges: 'gh-readonly-queue/**' }, []],
    ['nothing sets it', {}, undefined, []],
  ])('in a merge queue when %s', async (_, inputs, config, expected) => {
    const { options, warnings } = await resolveThroughAction(
      { ...TOKEN, ...inputs },
      { config, event: MERGE_QUEUE }
    );
    expect(options).toBeDefined();
    expect(warnings).toEqual(expected);
  });

  it('stays off on a push', async () => {
    const { options, warnings } = await resolveThroughAction(TOKEN, {
      config: { exitZeroOnChanges: true },
    });
    expect(options).toMatchObject({ exitZeroOnChanges: true });
    expect(warnings).toEqual([]);
  });
});
