import { describe, expect, it } from 'vitest';

import { branchOption } from '../options';
import { GitInfoOutput, gitInfoStep } from './gitInfo';

const applyGitInfoOutput = gitInfoStep.applyOutput;
const applyGitInfoPartial = gitInfoStep.applyPartial;
const extractGitInfoInput = gitInfoStep.extractInput;

const branchDecisions = {
  onlyChanged: false,
  skip: false,
  autoAcceptChanges: false,
  exitZeroOnChanges: false,
  exitOnceUploaded: false,
  forceRebuild: false,
  ignoreLastBuildOnBranch: false,
};

describe('applyGitInfoPartial', () => {
  it('writes git, projectMetadata, and exit code on skip-commit', () => {
    const ctx = { runtime: {} } as any;
    const git = { commit: 'abc' } as any;
    const projectMetadata = { hasRouter: true };
    applyGitInfoPartial(ctx, { phase: 'skip-commit', git, projectMetadata, branchDecisions });

    expect(ctx).toEqual({
      runtime: {},
      git,
      projectMetadata,
      exitCode: 0,
      exitCodeKey: 'OK',
      userError: false,
    });
    expect(ctx.git).toBe(git);
    expect(ctx.projectMetadata).toBe(projectMetadata);
  });

  it('writes rebuild-noop fields including rebuildForBuildId, storybookUrl, and forceRebuild', () => {
    const ctx = { runtime: {} } as any;
    const partial = {
      phase: 'rebuild-noop' as const,
      git: { commit: 'abc' } as any,
      projectMetadata: {},
      branchDecisions,
      isOnboarding: true,
      rebuildForBuildId: 'b1',
      rebuildForBuild: { id: 'b1' } as any,
      storybookUrl: 'https://x',
      setForceRebuild: true,
    };
    applyGitInfoPartial(ctx, partial);

    expect(ctx).toEqual({
      runtime: { forceRebuild: true },
      git: partial.git,
      projectMetadata: {},
      exitCode: 0,
      exitCodeKey: 'OK',
      userError: false,
      isOnboarding: true,
      rebuildForBuildId: 'b1',
      rebuildForBuild: partial.rebuildForBuild,
      storybookUrl: 'https://x',
    });
    expect(ctx.rebuildForBuild).toBe(partial.rebuildForBuild);
    expect(branchOption(ctx, 'forceRebuild')).toBe(true);
  });

  it('does not toggle forceRebuild on rebuild-noop when setForceRebuild is false', () => {
    const ctx = { runtime: {} } as any;
    applyGitInfoPartial(ctx, {
      phase: 'rebuild-noop',
      git: {} as any,
      projectMetadata: {},
      branchDecisions,
      isOnboarding: false,
      rebuildForBuildId: 'b1',
      rebuildForBuild: { id: 'b1' } as any,
      storybookUrl: 'https://x',
      setForceRebuild: false,
    });

    expect(ctx.runtime.forceRebuild).toBeUndefined();
  });
});

const baseOutput = (overrides: Partial<GitInfoOutput> = {}): GitInfoOutput => ({
  git: { commit: 'abc' } as any,
  projectMetadata: { hasRouter: true },
  branchDecisions,
  isOnboarding: false,
  turboSnap: undefined,
  build: undefined,
  setForceRebuild: false,
  rebuildForBuildId: undefined,
  ...overrides,
});

describe('applyGitInfoOutput', () => {
  it('writes git, projectMetadata, and isOnboarding on continue', () => {
    const ctx = { runtime: {} } as any;
    const output = baseOutput({ isOnboarding: true });
    applyGitInfoOutput(ctx, output);

    expect(ctx.git).toBe(output.git);
    expect(ctx.projectMetadata).toBe(output.projectMetadata);
    expect(ctx.isOnboarding).toBe(true);
  });

  it('writes turboSnap, build, and rebuildForBuildId when provided', () => {
    const ctx = { runtime: {} } as any;
    const turboSnap = { bailReason: { rebuild: true as const } };
    const build = { id: 'baseline' } as any;
    applyGitInfoOutput(ctx, baseOutput({ turboSnap, build, rebuildForBuildId: 'r1' }));

    expect(ctx.turboSnap).toBe(turboSnap);
    expect(ctx.build).toBe(build);
    expect(ctx.rebuildForBuildId).toBe('r1');
  });

  it('forces a rebuild only when setForceRebuild is true', () => {
    const ctx = { runtime: {} } as any;
    applyGitInfoOutput(ctx, baseOutput({ setForceRebuild: true }));
    expect(ctx.runtime.forceRebuild).toBe(true);
    expect(branchOption(ctx, 'forceRebuild')).toBe(true);

    const ctx2 = { runtime: {} } as any;
    applyGitInfoOutput(ctx2, baseOutput({ setForceRebuild: false }));
    expect(ctx2.runtime.forceRebuild).toBeUndefined();
    expect(branchOption(ctx2, 'forceRebuild')).toBe(false);
  });
});

describe('extractGitInfoInput', () => {
  it('sets expected fields on context', () => {
    const ctx = {
      runtime: {},
      options: {
        branchName: 'branch',
        ownerName: 'owner',
        repositorySlug: 'repo',
        patchBaseRef: 'base',
        fromCI: true,
        interactive: false,
        isLocalBuild: false,
        skip: false,
        ignoreLastBuildOnBranch: false,
        onlyChanged: false,
        externals: ['foo'],
        untraced: ['bar'],
      },
    } as any;

    const input = extractGitInfoInput(ctx);

    expect(input).toMatchObject({
      branchName: 'branch',
      ownerName: 'owner',
      repositorySlug: 'repo',
      patchBaseRef: 'base',
      fromCI: true,
      interactive: false,
      isLocalBuild: false,
      onlyChanged: false,
      externals: ['foo'],
      untraced: ['bar'],
      turboSnapByDefault: false,
    });
  });

  it.each([
    [{}, true, true],
    [{ onlyChanged: 'feature/*' }, 'feature/*', false],
    [{ onlyStoryFiles: ['src/Button.stories.tsx'] }, false, true],
    [{ onlyStoryNames: ['Button/Primary'] }, false, true],
    [{ playwright: true }, false, true],
    [{ cypress: true }, false, true],
    [{ vitest: true }, false, true],
    [{ vitest: true, onlyChanged: true }, true, false],
    [{ buildCommand: 'make build-storybook' }, true, true],
  ])('turns TurboSnap on by default for %o', (options, onlyChanged, turboSnapByDefault) => {
    const input = extractGitInfoInput({ runtime: {}, env: {}, options } as any);

    expect(input).toMatchObject({ onlyChanged, turboSnapByDefault });
  });

  it.each([
    [{}, false],
    [{ onlyChanged: true }, true],
  ])('keeps TurboSnap off by default when hash collection is off (%o)', (options, onlyChanged) => {
    const environment = { CHROMATIC_TURBOSNAP_DISABLE_HASHES: true };
    const input = extractGitInfoInput({ runtime: {}, env: environment, options } as any);

    expect(input.onlyChanged).toBe(onlyChanged);
  });
});
