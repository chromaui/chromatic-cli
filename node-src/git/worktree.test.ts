import { rmSync } from 'fs';
import path from 'path';
import { describe, expect, expectTypeOf, it } from 'vitest';

import TestLogger from '../lib/testLogger';
import {
  checkoutMergeBase,
  getCommit,
  GitTimeout,
  openRepository,
  RestorePoint,
  restoreWorkspace,
  Sha,
} from '.';
import { createDirectory, createRepository } from './pin/repository';

describe('checkoutMergeBase and restoreWorkspace', () => {
  it('describe the commit they moved HEAD to, in the repository they were given', async () => {
    const checkout = createRepository();
    const first = checkout.commit('first', { 'a.txt': 'a\n' });
    const second = checkout.commit('second', { 'a.txt': 'b\n' });
    process.chdir(createDirectory());
    const repository = openRepository({
      log: new TestLogger(),
      timeout: GitTimeout.default(),
      cwd: checkout.root,
    });
    const commit = async () => {
      const head = await getCommit(repository);
      return head.commit;
    };

    const before = await commit();
    const point = await checkoutMergeBase(repository, first as Sha);
    const onMergeBase = await commit();
    await restoreWorkspace(repository, point);

    expect([before, onMergeBase, await commit()]).toEqual([second, first, second]);
    expect(checkout.git('rev-parse', '--symbolic-full-name', 'HEAD')).toBe('refs/heads/main');
  });

  it('restore only to a point a checkout recorded', () => {
    expectTypeOf({ branch: 'main' }).not.toExtend<RestorePoint>();
    expectTypeOf({ commit: 'abc1234' }).not.toExtend<RestorePoint>();
    expectTypeOf({ branch: 'main', __brand: 'RestorePoint' as const }).not.toExtend<RestorePoint>();
  });
});

function onFeature(headFiles: Record<string, string> = {}) {
  const checkout = createRepository();
  const mergeBase = checkout.commit('merge base', {
    'package.json': '{}\n',
    'packages/ui/package.json': '{}\n',
  }) as Sha;
  checkout.git('checkout', '-q', '-b', 'feature');
  checkout.commit('feature', { 'a.txt': 'a\n', ...headFiles });
  // From a workspace package, as a monorepo runs the CLI.
  const repository = openRepository({
    log: new TestLogger(),
    timeout: GitTimeout.default(),
    cwd: path.join(checkout.root, 'packages/ui'),
  });
  return { checkout, mergeBase, repository };
}

describe('restoreWorkspace after an install wrote lockfiles', () => {
  it('deletes only the lockfiles that appeared since the merge base checkout', async () => {
    // The merge base lacks the rule that ignores the user's `manual/yarn.lock`.
    const { checkout, mergeBase, repository } = onFeature({ '.gitignore': 'manual/yarn.lock\n' });
    checkout.write({
      'packages/ui/yarn.lock': 'mine\n',
      'manual/yarn.lock': 'mine\n',
      'notes.txt': 'mine\n',
    });

    const point = await checkoutMergeBase(repository, mergeBase);
    checkout.write({
      'package-lock.json': '{}\n',
      'yarn.lock': 'installed\n',
      'bun.lock': 'installed\n',
      'bun.lockb': 'installed\n',
      'packages/ui/pnpm-lock.yaml': 'installed\n',
      'node_modules/dep/package-lock.json': '{}\n',
    });
    await restoreWorkspace(repository, point);

    expect(checkout.git('ls-files', '--others').split('\n').sort()).toEqual([
      'manual/yarn.lock',
      'node_modules/dep/package-lock.json',
      'notes.txt',
      'packages/ui/yarn.lock',
    ]);
  });

  it('returns to a branch that commits a lockfile the merge base lacks', async () => {
    const { checkout, mergeBase, repository } = onFeature({ 'package-lock.json': '{}\n' });

    const point = await checkoutMergeBase(repository, mergeBase);
    checkout.write({ 'package-lock.json': '{\n  "installed": true\n}\n' });
    await restoreWorkspace(repository, point);

    expect(checkout.git('rev-parse', '--symbolic-full-name', 'HEAD')).toBe('refs/heads/feature');
    expect(checkout.git('status', '--porcelain')).toBe('');
  });
});

// Without a reflog, `git checkout -` has no earlier checkout to return to.
function withoutReflog() {
  const checkout = createRepository();
  checkout.git('config', 'core.logAllRefUpdates', 'false');
  rmSync(path.join(checkout.root, '.git', 'logs'), { recursive: true, force: true });
  const mergeBase = checkout.commit('merge base') as Sha;
  checkout.git('checkout', '-q', '-b', 'feature');
  checkout.commit('feature');
  const repository = openRepository({
    log: new TestLogger(),
    timeout: GitTimeout.default(),
    cwd: checkout.root,
  });
  // `HEAD` when detached. Not `git branch --show-current`, which git 2.15 doesn't have.
  const head = () => ({
    reference: checkout.git('rev-parse', '--symbolic-full-name', 'HEAD'),
    commit: checkout.git('rev-parse', 'HEAD'),
  });
  return { checkout, mergeBase, repository, head };
}

describe('restoreWorkspace without a reflog', () => {
  it('returns to the starting branch, even with a tag named like it', async () => {
    const { checkout, mergeBase, repository, head } = withoutReflog();
    checkout.git('tag', 'feature', 'main');
    const start = head();

    const point = await checkoutMergeBase(repository, mergeBase);
    expect(head().commit).toBe(mergeBase);
    await restoreWorkspace(repository, point);

    expect(point).toEqual({ branch: 'feature', untrackedLockfiles: [] });
    expect(head()).toEqual(start);
  });

  it('returns to the starting commit when HEAD was detached', async () => {
    const { checkout, mergeBase, repository, head } = withoutReflog();
    checkout.git('checkout', '-q', '--detach');
    const start = head();

    const point = await checkoutMergeBase(repository, mergeBase);
    await restoreWorkspace(repository, point);

    expect(point).toEqual({ commit: start.commit, untrackedLockfiles: [] });
    expect(head()).toEqual({ reference: 'HEAD', commit: start.commit });
  });

  it('fails instead of checking out a file when the branch is gone', async () => {
    const { checkout, mergeBase, repository } = withoutReflog();
    checkout.commit('add a file named like the branch', { feature: 'a file, not a branch' });
    const point = await checkoutMergeBase(repository, mergeBase);
    checkout.git('branch', '-D', 'feature');

    await expect(restoreWorkspace(repository, point)).rejects.toThrow('invalid reference: feature');
  });

  it('rethrows a failure that does not mean HEAD is detached', async () => {
    const repository = openRepository({
      log: new TestLogger(),
      timeout: GitTimeout.default(),
      cwd: createDirectory(),
    });

    await expect(checkoutMergeBase(repository, 'abc1234' as Sha)).rejects.toThrow(
      'git symbolic-ref -q HEAD'
    );
  });
});
