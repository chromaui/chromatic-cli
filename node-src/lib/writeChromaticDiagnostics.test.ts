import { mkdirSync, rmSync } from 'fs';
import jsonfile from 'jsonfile';
import path from 'path';
import { describe, expect, it, vi } from 'vitest';

import type { RestorePoint } from '../git';
import { prepareWorkspaceStep } from '../tasks/prepareWorkspace';
import { createLogger } from './log';
import { removeChromaticDiagnostics, writeChromaticDiagnostics } from './writeChromaticDiagnostics';

vi.mock('jsonfile');
vi.mock('fs');

describe('diagnostics file contents', () => {
  const diagnosticsFile = 'chromatic-diagnostics.json';

  // Returns what `writeChromaticDiagnostics` writes to the diagnostics file for `ctx`.
  const writtenDiagnostics = async (ctx: Record<string, any>) => {
    await writeChromaticDiagnostics({
      log: createLogger(),
      ...ctx,
      options: { diagnosticsFile, ...ctx.options },
    } as any);
    return vi.mocked(jsonfile.writeFile).mock.lastCall?.[1];
  };

  it('writes the context object', async () => {
    const ctx = { build: { number: 1 } };
    expect(await writtenDiagnostics(ctx)).toEqual({ ...ctx, options: { diagnosticsFile } });
  });

  it('records where --patch-build restores the workspace to', async () => {
    const ctx = { log: createLogger(), options: { diagnosticsFile } } as any;
    const restorePoint = { branch: 'feature' } as RestorePoint;
    await prepareWorkspaceStep.applyOutput(ctx, { mergeBase: 'abc1234', restorePoint });

    await writeChromaticDiagnostics(ctx);

    expect(vi.mocked(jsonfile.writeFile).mock.lastCall?.[1]).toEqual({
      mergeBase: 'abc1234',
      options: { diagnosticsFile },
      restorePoint: { branch: 'feature' },
    });
  });

  it('omits certain fields', async () => {
    const ctx = {
      analytics: {},
      argv: [],
      branchDecisions: { skip: false },
      client: {},
      env: {},
      pkg: {},
      repository: {},
    };
    expect(await writtenDiagnostics(ctx)).toEqual({ options: { diagnosticsFile } });
  });

  it('redacts sensitive fields', async () => {
    const ctx = {
      build: { number: 1, reportToken: 'foo' },
      flags: { projectToken: 'bar' },
      extraOptions: { userToken: 'baz' },
      options: { originalArgv: ['-t', 'bar'] },
      packageJson: { scripts: { chromatic: 'chromatic -t bar', ci: 'chromatic -t qux' } },
      env: { CHROMATIC_PROJECT_TOKEN: 'qux' },
    };
    expect(await writtenDiagnostics(ctx)).toEqual({
      build: { number: 1, reportToken: undefined },
      flags: { projectToken: undefined },
      extraOptions: { userToken: undefined },
      options: { diagnosticsFile, originalArgv: undefined },
      packageJson: {
        scripts: { chromatic: 'chromatic -t <redacted>', ci: 'chromatic -t <redacted>' },
      },
    });
  });
});

describe('writeChromaticDiagnostics', () => {
  it('should create the parent directory if it does not exist', async () => {
    const ctx = {
      log: createLogger(),
      options: { diagnosticsFile: '/tmp/doesnotexist/diagnostics.json' },
    };
    await writeChromaticDiagnostics(ctx as any);

    expect(mkdirSync).toHaveBeenCalledWith(path.dirname(ctx.options.diagnosticsFile), {
      recursive: true,
    });
    expect(jsonfile.writeFile).toHaveBeenCalledWith(
      ctx.options.diagnosticsFile,
      expect.any(Object),
      expect.any(Object)
    );
  });
});

describe('removeChromaticDiagnostics', () => {
  it('removes the configured diagnostics file', () => {
    const ctx = {
      log: createLogger(),
      options: { diagnosticsFile: 'chromatic-diagnostics.json' },
    };
    removeChromaticDiagnostics(ctx as any);

    expect(rmSync).toHaveBeenCalledWith('chromatic-diagnostics.json', { force: true });
  });

  it('does nothing when no diagnostics file is configured', () => {
    const ctx = { log: createLogger(), options: {} };
    removeChromaticDiagnostics(ctx as any);

    expect(rmSync).not.toHaveBeenCalled();
  });
});
