import { execa as execaDefault } from 'execa';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { exitCodes, TaskFailure } from '../../lib/setExitCode';
import TestLogger from '../../lib/testLogger';
import { Context } from '../../types';
import { awaitEarlyBuild, canStartEarlyBuild, startEarlyBuild } from './earlyBuild';

vi.mock('execa', async (importOriginal) => {
  const actual = await importOriginal<typeof import('execa')>();
  return { ...actual, execa: vi.fn() };
});

vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>();
  return { ...actual, readFileSync: vi.fn(() => 'mock log content') };
});

const execa = vi.mocked(execaDefault);

const deferred = () => Promise.withResolvers<undefined>();

const makeContext = (overrides: Record<string, unknown> = {}) =>
  ({
    env: { CHROMATIC_EXPERIMENTAL_EARLY_BUILD: true, STORYBOOK_BUILD_TIMEOUT: 60_000 },
    log: new TestLogger(),
    options: { buildScriptName: 'build-storybook', outputDir: 'out' },
    flags: {},
    storybook: { version: '9.0.0' },
    git: {},
    ...overrides,
  }) as unknown as Context;

const makeDeps = (ctx: Context) => ({ ...ctx, report: vi.fn() }) as any;

beforeEach(() => {
  execa.mockReset();
});

describe('canStartEarlyBuild', () => {
  it('starts only when the flag is set and the build needs no later pipeline values', () => {
    expect(canStartEarlyBuild(makeContext())).toBe(true);
    expect(
      canStartEarlyBuild(makeContext({ env: { CHROMATIC_EXPERIMENTAL_EARLY_BUILD: false } }))
    ).toBe(false);
    expect(canStartEarlyBuild(makeContext({ options: { storybookBuildDir: 'sb' } }))).toBe(false);
    expect(canStartEarlyBuild(makeContext({ isReactNativeApp: true }))).toBe(false);
    expect(canStartEarlyBuild(makeContext({ options: { playwright: true } }))).toBe(false);
  });
});

describe('startEarlyBuild', () => {
  it('spawns the build immediately and hands the same run to the build step', async () => {
    const command = deferred();
    execa.mockReturnValue(command.promise as any);
    const ctx = makeContext({
      options: { buildScriptName: 'build-storybook', outputDir: 'out', onlyChanged: 'main' },
    });

    const earlyBuild = await startEarlyBuild(ctx);

    expect(execa).toHaveBeenCalledTimes(1);
    // TurboSnap may still turn out to be unavailable, but the stats file must be there if it isn't.
    expect(earlyBuild.buildCommand).toContain('--stats-json=out');

    command.resolve(undefined);
    const result = await awaitEarlyBuild(earlyBuild)(makeDeps(ctx), {} as any);

    expect(execa).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      kind: 'continue',
      output: {
        sourceDir: 'out',
        skippedWithPrebuilt: false,
        buildCommand: earlyBuild.buildCommand,
        buildLogFile: undefined,
      },
    });
  });

  it('reports a failed build only when the build step awaits it', async () => {
    const command = deferred();
    execa.mockReturnValue(command.promise as any);
    const ctx = makeContext();

    const earlyBuild = await startEarlyBuild(ctx);
    command.reject(new Error('webpack exploded'));
    await new Promise((resolve) => setImmediate(resolve));
    expect(ctx.log.error).not.toHaveBeenCalled();

    const result = awaitEarlyBuild(earlyBuild)(makeDeps(ctx), {} as any);

    await expect(result).rejects.toBeInstanceOf(TaskFailure);
    await expect(result).rejects.toMatchObject({ exitCode: exitCodes.NPM_BUILD_STORYBOOK_FAILED });
    expect(ctx.log.error).toHaveBeenCalledWith(expect.stringContaining('webpack exploded'));
  });

  it('kills a build the pipeline never reached', async () => {
    let cancelSignal: AbortSignal | undefined;
    execa.mockImplementation(((_cmd: string, _args: string[], options: any) => {
      cancelSignal = options.cancelSignal;
      return new Promise((_resolve, reject) => {
        options.cancelSignal.addEventListener('abort', () => reject(new Error('killed')));
      });
    }) as any);

    const earlyBuild = await startEarlyBuild(makeContext());
    await earlyBuild.cancel();

    expect(cancelSignal?.aborted).toBe(true);
  });
});
