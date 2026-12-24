import { stripVTControlCharacters } from 'node:util';

import { describe, expect, it, vi } from 'vitest';

import TestLogger from '../lib/testLogger';
import { keepBranchDecisions } from '../options';
import { runSteps } from '../renderer/steps';
import { createBaseTestContext, log, noBranchOptions } from './__fixtures__/snapshotHarness';
import { snapshotStep } from './snapshot';

const applySnapshotOutput = snapshotStep.applyOutput;

describe('applySnapshotOutput', () => {
  it('sets the exit code, writes the build onto ctx, and logs the passed message', () => {
    const build = { number: 1, changeCount: 0, webUrl: 'https://x' } as any;
    const ctx = { log, options: {} } as any;
    applySnapshotOutput(ctx, { outcome: 'OK', log: 'passed', build });

    expect(ctx.build).toBe(build);
    expect(ctx.exitCode).toBe(0);
    expect(ctx.log.info).toHaveBeenCalled();
  });

  it('sets the changes exit code as a user error and logs the changes message', () => {
    const build = { number: 1, changeCount: 2, webUrl: 'https://x' } as any;
    const ctx = { log, options: {} } as any;
    applySnapshotOutput(ctx, { outcome: 'BUILD_HAS_CHANGES', log: 'changes', build });

    expect(ctx.exitCode).toBe(1);
    expect(ctx.userError).toBe(true);
    expect(ctx.log.error).toHaveBeenCalled();
  });

  it('logs the completed-build summary for a pending build', () => {
    const build = { number: 1, changeCount: 2, status: 'PENDING', webUrl: 'https://x' } as any;
    const ctx = { log, options: {} } as any;
    applySnapshotOutput(ctx, { outcome: 'OK', log: 'passed', build });

    expect(ctx.exitCode).toBe(0);
    expect(ctx.log.info).toHaveBeenCalledWith(expect.stringContaining('View Build 1: https://x'));
  });
});

// A fresh logger per test, and `actualTestCount: 0` keeps the `pending` transition off the stats
// path. The task self-skips before it polls.
const createSkipContext = (overrides: any): any => {
  const ctx = {
    ...createBaseTestContext(),
    log: new TestLogger(),
    build: { actualTestCount: 0 },
    ...overrides,
  };
  keepBranchDecisions(ctx, noBranchOptions);
  return ctx;
};

describe('snapshot step skip frames', () => {
  it('renders the dry-run frame and does not set an exit code', async () => {
    const ctx = createSkipContext({ options: { dryRun: true } });

    await runSteps(ctx, [snapshotStep]);

    expect(ctx.log.info).toHaveBeenCalledWith(expect.stringContaining('Skipped due to --dry-run'));
    expect(ctx.client.runQuery).not.toHaveBeenCalled();
    expect(ctx.exitCode).toBeUndefined();
  });

  it('renders the dry-run frame when ctx.build is undefined', async () => {
    const ctx = createSkipContext({ options: { dryRun: true }, build: undefined });

    await expect(runSteps(ctx, [snapshotStep])).resolves.toBeUndefined();

    expect(ctx.log.info).toHaveBeenCalledWith(expect.stringContaining('Skipped due to --dry-run'));
    expect(ctx.exitCode).toBeUndefined();
  });

  it('renders a generic pending frame when ctx.build is the TurboSnap baseline build', async () => {
    // With --only-changed, gitInfo stores the baseline build, which has no test counts, and a dry
    // run never replaces it.
    const ctx = createSkipContext({
      options: { dryRun: true },
      build: { id: 'baseline', number: 1, status: 'PASSED', webUrl: 'https://example.com' },
      onlyStoryFiles: ['./src/Button.stories.tsx'],
    });

    await runSteps(ctx, [snapshotStep]);

    expect(ctx.log.info).toHaveBeenNthCalledWith(1, 'Test your stories');
  });

  it('renders the publish-only skip frame when ctx.skipSnapshots is set', async () => {
    const ctx = createSkipContext({ skipSnapshots: true, isPublishOnly: true });

    await runSteps(ctx, [snapshotStep]);

    expect(ctx.log.info).toHaveBeenCalledWith(
      expect.stringContaining('No UI tests or UI review enabled')
    );
    expect(ctx.exitCode).toBeUndefined();
  });

  it('renders the --exit-once-uploaded skip frame when ctx.skipSnapshots is set', async () => {
    const ctx = createSkipContext({ skipSnapshots: true });

    await runSteps(ctx, [snapshotStep]);

    expect(ctx.log.info).toHaveBeenCalledWith(
      expect.stringContaining('Skipped due to --exit-once-uploaded')
    );
    expect(ctx.client.runQuery).not.toHaveBeenCalled();
  });
});

// Run the snapshot step in a terminal for a build Chromatic completes with `status`, and return the
// line its Clack renderer ends the step with and the line under it.
const runInTerminal = async (status: string) => {
  const ctx = createSkipContext({
    options: { interactive: true },
    build: { app: {}, number: 7, actualTestCount: 0, features: {} },
  });
  ctx.client.runQuery.mockResolvedValue({ app: { build: { status, completedAt: 1 } } });
  let written = '';
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    written += String(chunk);
    return true;
  });
  try {
    await runSteps(ctx, [snapshotStep]);
  } finally {
    write.mockRestore();
  }
  const lines = stripVTControlCharacters(written).split('\n');
  const index = lines.findIndex((line) => line.includes('Build 7'));
  return { line: lines[index], next: lines[index + 1] };
};

describe('snapshot step completion in a terminal', () => {
  it('marks a passed build with the success mark', async () => {
    const { line } = await runInTerminal('PASSED');
    expect(line).toMatch(/^◆ {2}Build 7 passed!/);
  });

  it.for([
    ['BROKEN', 'Build 7 failed after'],
    ['FAILED', 'Build 7 failed due to system error'],
    ['CANCELLED', 'Build 7 canceled'],
  ])('marks a %s build with the error mark', async ([status, title]) => {
    const { line } = await runInTerminal(status);
    expect(line.startsWith(`■  ${title}`), line).toBe(true);
  });

  it('keeps the explanation under a failed build', async () => {
    const { next } = await runInTerminal('FAILED');
    expect(next).toContain('Please try again, or contact us if the problem persists');
  });
});
