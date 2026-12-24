// Registers the mocks before `.` loads the modules they replace, so it stays the first import.
import './__fixtures__/runMocks';

import dns from 'dns';
import { statSync } from 'fs';
import { confirm } from 'node-ask';
import path from 'path';
import { readPackageUp } from 'read-package-up';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { getGitInfo, run, runAll } from '.';
import {
  announcedBuild,
  checkoutMergeBase,
  fetch,
  getBranch,
  getCommit,
  getContext,
  getSlug,
  mockBuildFeatures,
  publishedBuild,
  restoreWorkspace,
  uploadedHashes,
} from './__fixtures__/runHarness';
import type { RestorePoint } from './git';
import * as checkout from './git/checkout';
import * as checkPackageJson from './lib/checkPackageJson';
import TestLogger from './lib/testLogger';
import { patchModulePath } from './lib/testUtilities';
import invalidPackageJson from './ui/messages/errors/invalidPackageJson';

it('fails with INVALID_OPTIONS when package.json has no scripts and Storybook must be built', async () => {
  const ctx = getContext(['--project-token', 'asdf1234']);
  ctx.packageJson = { name: 'my-app' };
  ctx.packagePath = '/path/to/package.json';
  // Node API callers such as the Visual Tests addon run in their own process, so the CLI must not exit it.
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
  onTestFinished(() => exit.mockRestore());
  await runAll(ctx);
  expect(exit).not.toHaveBeenCalled();
  expect(ctx.exitCode).toBe(254);
  expect(ctx.testLogger.errors[0]).toContain(invalidPackageJson('/path/to/package.json'));
});

it('runs no report task on a dry run, which tests no build', async () => {
  const ctx = getContext(['--project-token=asdf1234', '--junit-report', '--dry-run']);
  const onTaskStart = vi.fn();
  ctx.extraOptions = { experimental_onTaskStart: onTaskStart };
  await runAll(ctx);

  expect(ctx.exitCode).toBe(0);
  expect(onTaskStart).toHaveBeenCalledWith(expect.objectContaining({ task: 'snapshot' }));
  expect(onTaskStart).not.toHaveBeenCalledWith(expect.objectContaining({ task: 'report' }));
  expect(ctx.reportPath).toBeUndefined();
});

it('runs in simple situations', async () => {
  const ctx = getContext(['--project-token=asdf1234']);
  await runAll(ctx);

  expect(ctx.exitCode).toBe(1);
  expect({ ...announcedBuild, ...publishedBuild }).toMatchObject({
    branch: 'branch',
    commit: 'commit',
    committedAt: new Date(1234).toISOString(),
    parentCommits: ['baseline'],
    fromCI: false,
    packageVersion: expect.any(String),
    storybookVersion: '5.1.0',
    committerEmail: 'test@test.com',
    committerName: 'tester',
    storybookUrl: 'https://5d67dc0374b2e300209c41e7-pfkaemtlit.chromatic.com/',
  });
});

describe('with patch builds', () => {
  it('checks out the merge base before gathering git info', async () => {
    const callOrder: string[] = [];
    checkoutMergeBase.mockImplementation(async () => {
      callOrder.push('checkout');
      return { branch: 'feature' } as RestorePoint;
    });
    getCommit.mockImplementation(async () => {
      callOrder.push('getCommit');
      return {
        commit: 'commit',
        committedAt: 1234,
        committerEmail: 'test@test.com',
        committerName: 'tester',
      };
    });

    const ctx = getContext(['--project-token=asdf1234', '--patch-build=feature...main']);
    await runAll(ctx);

    expect(checkoutMergeBase).toHaveBeenCalledWith(expect.anything(), 'mergebasesha');
    expect(callOrder.indexOf('checkout')).toBeLessThan(callOrder.indexOf('getCommit'));
  });

  it('restores the original branch even when a later step fails', async () => {
    getCommit.mockRejectedValue(new Error('boom'));

    const ctx = getContext(['--project-token=asdf1234', '--patch-build=feature...main']);
    await runAll(ctx);

    expect(checkoutMergeBase).toHaveBeenCalledWith(expect.anything(), 'mergebasesha');
    expect(restoreWorkspace).toHaveBeenCalledWith(expect.anything(), { branch: 'feature' });
  });
});

it('supports projectId + userToken', async () => {
  const ctx = getContext([]);
  ctx.env.CHROMATIC_PROJECT_TOKEN = '';
  ctx.extraOptions = { projectId: 'project-id', userToken: 'user-token' };
  await runAll(ctx);
  expect(ctx.exitCode).toBe(1);
});

it('returns 0 with exit-zero-on-changes', async () => {
  const ctx = getContext(['--project-token=asdf1234', '--exit-zero-on-changes']);
  await runAll(ctx);
  expect(ctx.exitCode).toBe(0);
});

it('returns 0 with exit-once-uploaded', async () => {
  const ctx = getContext(['--project-token=asdf1234', '--exit-once-uploaded']);
  await runAll(ctx);
  expect(ctx.exitCode).toBe(0);
});

it('returns 0 when the build is publish only', async () => {
  mockBuildFeatures.features = { uiTests: false, uiReview: false };
  const ctx = getContext(['--project-token=asdf1234']);
  await runAll(ctx);
  expect(ctx.exitCode).toBe(0);
});

it('should exit with code 0 when the current branch is skipped', async () => {
  const ctx = getContext(['--project-token=asdf1234', '--skip=branch']);
  await runAll(ctx);
  expect(ctx.exitCode).toBe(0);
});

it('passes autoAcceptChanges to the index', async () => {
  const ctx = getContext(['--project-token=asdf1234', '--auto-accept-changes']);
  await runAll(ctx);
  expect(announcedBuild).toMatchObject({ autoAcceptChanges: true });
});

it('passes autoAcceptChanges to the index based on branch', async () => {
  await runAll(getContext(['--project-token=asdf1234', '--auto-accept-changes=branch']));
  expect(announcedBuild).toMatchObject({ autoAcceptChanges: true });

  await runAll(getContext(['--project-token=asdf1234', '--auto-accept-changes=wrong-branch']));
  expect(announcedBuild).toMatchObject({ autoAcceptChanges: false });
});

it('uses custom DNS server if provided', async () => {
  const ctx = getContext(['--project-token=asdf1234']);
  ctx.env.CHROMATIC_DNS_SERVERS = ['1.2.3.4'];
  await runAll(ctx);
  expect(dns.setServers).toHaveBeenCalledWith(['1.2.3.4']);
  // fetch is mocked, so call the agent's lookup ourselves to check it resolves through `dns`.
  (fetch as any).mock.calls[0][1].agent.options.lookup('index.chromatic.com', {}, vi.fn());
  expect(dns.resolve).toHaveBeenCalledWith('index.chromatic.com', expect.any(Function));
});

describe('with TurboSnap', () => {
  it('provides onlyStoryFiles to build', async () => {
    const ctx = getContext(['--project-token=asdf1234', '--only-changed']);
    await runAll(ctx);

    expect(ctx.exitCode).toBe(1);
    expect(ctx.onlyStoryFiles).toEqual(['./src/foo.stories.js']);
    expect(publishedBuild.onlyStoryFiles).toEqual(['./src/foo.stories.js']);
  });

  it('builds the TurboSnap 2.0 manifest and uploads its hashes', async () => {
    const ctx = getContext(['--project-token=asdf1234', '--only-changed']);
    await runAll(ctx);

    expect(uploadedHashes).toMatchObject({ buildId: 'build-id', flags: { onlyChanged: true } });
    expect(Object.keys(uploadedHashes.storyFileHashes)).not.toHaveLength(0);
  });
});

it('checks for updates', async () => {
  const ctx = getContext(['--project-token=asdf1234']);
  ctx.pkg.version = '4.3.2';
  await runAll(ctx);
  expect(ctx.exitCode).toBe(1);
  expect(ctx.testLogger.warnings[0]).toMatch('Using outdated package');
  expect(fetch).toHaveBeenCalledWith('https://npm.example.com/chromatic', expect.anything());
});

it('prompts you to add a script to your package.json', async () => {
  process.stdout.isTTY = true; // enable interactive mode
  const ctx = getContext(['--project-token=asdf1234']);
  await runAll(ctx);
  expect(ctx.exitCode).toBe(1);
  expect(confirm).toHaveBeenCalled();
});

it('does not prompt you to add a script to your package.json for E2E builds', async () => {
  // The build has to get far enough to reach the check, so let it find Playwright's build script.
  onTestFinished(
    patchModulePath(
      '@chromatic-com/playwright/bin/build-archive-storybook',
      'path/to/@chromatic-com/playwright/bin/build-archive-storybook'
    )
  );
  process.stdout.isTTY = true; // enable interactive mode, where the check would prompt
  const spy = vi.spyOn(checkPackageJson, 'default');
  const ctx = getContext(['--project-token=asdf1234', '--playwright']);
  await runAll(ctx);
  expect(ctx.exitCode).toBe(1);
  expect(ctx.options.interactive).toBe(true);
  expect(spy).not.toHaveBeenCalled();
  expect(confirm).not.toHaveBeenCalled();
});

describe('getGitInfo', () => {
  it('should retreive git info', async () => {
    const result = await getGitInfo(getContext([]));
    expect(result).toMatchObject({
      branch: 'branch',
      commit: 'commit',
      committedAt: 1234,
      committerEmail: 'test@test.com',
      committerName: 'tester',
      slug: 'user/repo',
      uncommittedHash: 'abc123',
      userEmail: 'test@test.com',
      userEmailHash: undefined,
      cloneDepth: 'full',
      cloneFilter: 'full',
    });
  });

  it("runs git with the caller's gitTimeout", async () => {
    await getGitInfo({ log: new TestLogger(), options: { gitTimeout: 50 } });
    // The repository getGitInfo opened carries the timeout.
    expect(getBranch).toHaveBeenCalledWith(expect.objectContaining({ timeout: 50 }));
  });

  it('returns an empty uncommitted hash when it cannot be computed', async () => {
    vi.mocked(checkout.getUncommittedHash).mockResolvedValueOnce(undefined);
    const result = await getGitInfo(getContext([]));
    expect(result).toMatchObject({ branch: 'branch', commit: 'commit', uncommittedHash: '' });
  });

  it('should still return getInfo if no origin url', async () => {
    getSlug.mockResolvedValue(undefined);
    const result = await getGitInfo(getContext([]));
    expect(result).toMatchObject({
      branch: 'branch',
      commit: 'commit',
      committedAt: 1234,
      committerEmail: 'test@test.com',
      committerName: 'tester',
      slug: '',
      uncommittedHash: 'abc123',
      userEmail: 'test@test.com',
      userEmailHash: undefined,
      cloneDepth: 'full',
      cloneFilter: 'full',
    });
  });
});

describe('parsing package.json', () => {
  it('should handle invalid `version` strings', async () => {
    const cwd = vi
      .spyOn(process, 'cwd')
      .mockReturnValue(path.resolve('./node-src/__mocks__/invalidPackageJson'));
    onTestFinished(() => cwd.mockRestore());

    const result = await run({ flags: { dryRun: true } });
    expect(result.code).toBeDefined();
  });

  it('fails as a user error that names the file when it is not valid JSON', async () => {
    // packages/ui has a directory named package.json, which the lookup must skip.
    const directory = path.join(import.meta.dirname, '__mocks__', 'malformedPackageJson');
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(path.join(directory, 'packages', 'ui'));
    onTestFinished(() => cwd.mockRestore());

    const error = await run({ flags: { dryRun: true } }).catch((err) => err);
    expect(error).toMatchObject({ name: 'TaskFailure', userError: true });
    expect(error.message).toContain(`(line 5 column 3) in ${path.join(directory, 'package.json')}`);
  });

  it('names the file when a nearer package.json path fails to stat', async () => {
    const directory = path.join(import.meta.dirname, '__mocks__', 'malformedPackageJson');
    const decoy = path.join(directory, 'packages', 'ui', 'package.json');
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(path.dirname(decoy));
    onTestFinished(() => cwd.mockRestore());
    const actualFs = await vi.importActual<typeof import('fs')>('fs');
    vi.mocked(statSync).mockImplementation(((file: string, options?: object) => {
      if (file === decoy) throw Object.assign(new Error('ELOOP'), { code: 'ELOOP' });
      return actualFs.statSync(file, options);
    }) as typeof statSync);
    onTestFinished(() => {
      vi.mocked(statSync).mockReset();
    });

    const error = await run({ flags: { dryRun: true } }).catch((err) => err);
    // The decoy is a directory, which the lookup skips without the fault, so check the fault fired.
    expect(vi.mocked(statSync).mock.results).toContainEqual({
      type: 'throw',
      value: expect.objectContaining({ code: 'ELOOP' }),
    });
    expect(error).toMatchObject({ name: 'TaskFailure', userError: true });
    expect(error.message).toContain(`(line 5 column 3) in ${path.join(directory, 'package.json')}`);
  });

  it('rethrows other errors reading it, so they are still reported', async () => {
    const readError = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    vi.mocked(readPackageUp).mockRejectedValueOnce(readError);

    await expect(run({ flags: { dryRun: true } })).rejects.toBe(readError);
  });
});

describe('Node version warning', () => {
  it('logs a warning when the current Node version is unsupported', async () => {
    vi.spyOn(process, 'versions', 'get').mockReturnValue({
      ...process.versions,
      node: '18.0.0',
    });
    const log = new TestLogger();

    await run({ flags: { dryRun: true }, options: { log } });

    expect(log.warnings.some((w) => w.includes('Unsupported Node.js version'))).toBe(true);
  });

  it('does not log a warning when the current Node version is supported', async () => {
    vi.spyOn(process, 'versions', 'get').mockReturnValue({
      ...process.versions,
      node: '22.0.0',
    });
    const log = new TestLogger();

    await run({ flags: { dryRun: true }, options: { log } });

    expect(log.warnings.some((w) => w.includes('Unsupported Node.js version'))).toBe(false);
  });
});
