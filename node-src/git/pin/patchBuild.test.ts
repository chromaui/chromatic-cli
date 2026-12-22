import { readFileSync, rmSync } from 'fs';
import path from 'path';
import { describe, expect, it, vi } from 'vitest';

import TestLogger from '../../lib/testLogger';
import { prepareWorkspaceStep } from '../../tasks/prepareWorkspace';
import { runRestoreWorkspace } from '../../tasks/restoreWorkspace';
import { GitTimeout, openRepository } from '..';
import { cloneRepository, createRepository, normalize, TestRepository } from './repository';

// Installing stands in for the package manager by changing the lockfile, as an install can.
vi.mock('../../lib/installDependencies', () => ({
  installDependencies: vi.fn(async () => {
    const { writeFileSync } = await import('fs');
    writeFileSync('yarn.lock', 'changed by install\n');
  }),
}));

const input = { patchHeadRef: 'feature', patchBaseRef: 'main' };

/**
 * A clone checked out on `feature`, which tracks `origin/feature`, with a local `main` that has
 * moved on since `feature` branched off it.
 *
 * @returns The clone, its origin, and the names its commits normalize to.
 */
function patchCheckout() {
  const origin = createRepository();
  const base = origin.commit('base', { 'package.json': '{}\n', 'yarn.lock': 'base\n' });
  origin.git('checkout', '-q', '-b', 'feature');
  // The branch changes the lockfile too, so restoring it only works after the install's changes to
  // the lockfile at the merge base are discarded.
  const feature = origin.commit('feature', {
    'src/Button.tsx': 'export const Button = 2;\n',
    'yarn.lock': 'feature\n',
  });
  origin.git('checkout', '-q', 'main');
  const main = origin.commit('main', { 'src/Other.tsx': 'export const Other = 1;\n' });
  const clone = cloneRepository(origin, '--branch=feature');
  clone.git('branch', '-q', 'main', 'origin/main');
  // Without a reflog, as some CI checkouts have, `git checkout -` has nothing to return to.
  clone.git('config', 'core.logAllRefUpdates', 'false');
  rmSync(path.join(clone.root, '.git', 'logs'), { recursive: true, force: true });
  process.chdir(clone.root);
  const names = {
    [origin.root]: '<origin>',
    [clone.root]: '<clone>',
    [base]: '<base>',
    [feature]: '<feature>',
    [main]: '<main>',
  };
  return { origin, clone, names };
}

const makeDeps = () => {
  const log = new TestLogger();
  const repository = openRepository({ log, timeout: GitTimeout.default() });
  return { log, options: {}, repository, report: vi.fn() } as any;
};

// Where the checkout is: the branch or detached commit, the lockfile, and what git reports.
const where = (clone: TestRepository) => ({
  head: clone.git('rev-parse', '--symbolic-full-name', 'HEAD'),
  commit: clone.git('rev-parse', 'HEAD'),
  lockfile: readFileSync(path.join(clone.root, 'yarn.lock'), 'utf8'),
  status: clone.git('status', '--porcelain'),
});

describe('--patch-build', () => {
  it('checks out the merge base, then restores the branch and drops lockfile changes', async () => {
    const { clone, names } = patchCheckout();
    const deps = makeDeps();

    const prepared = await prepareWorkspaceStep.run(deps, input);
    const duringBuild = where(clone);
    if (prepared.kind !== 'continue') throw new Error(`Unexpected ${prepared.kind}`);
    await runRestoreWorkspace(deps, prepared.output.restorePoint);

    expect(
      normalize(
        {
          prepared,
          reported: deps.report.mock.calls.map(([update]) => update.output),
          duringBuild,
          afterRestore: where(clone),
        },
        names
      )
    ).toMatchInlineSnapshot(`
      {
        "afterRestore": {
          "commit": "<feature>",
          "head": "refs/heads/feature",
          "lockfile": "feature
      ",
          "status": "",
        },
        "duringBuild": {
          "commit": "<base>",
          "head": "HEAD",
          "lockfile": "changed by install
      ",
          "status": "M yarn.lock",
        },
        "prepared": {
          "kind": "continue",
          "output": {
            "mergeBase": "<base>",
            "restorePoint": {
              "branch": "feature",
              "untrackedLockfiles": [],
            },
          },
        },
        "reported": [
          "Looking up the git merge base for 'feature' on 'main'",
          "Checking out merge base commit '<base>:short'",
          "Installing dependencies",
        ],
      }
    `);
  });

  // Git lists the two merge bases in an order set by commit dates, so each order is pinned: the CLI
  // prefers the one on the base branch, whichever git lists first.
  it.each([
    { order: "feature's commit first", mainFirst: false, listed: ['<right>', '<left>'] },
    { order: "main's commit first", mainFirst: true, listed: ['<left>', '<right>'] },
  ])(
    'picks the base branch of two merge bases after a criss-cross merge, $order',
    async ({ mainFirst, listed }) => {
      // Each branch merges the other's commit, so both commits are best common ancestors.
      const origin = createRepository();
      const base = origin.commit('base', { 'package.json': '{}\n', 'yarn.lock': 'base\n' });
      origin.git('branch', 'feature');
      const onBranch = (branch: string, file: string) => {
        origin.git('checkout', '-q', branch);
        return origin.commit(file, { [`src/${file}.tsx`]: `${file}\n` });
      };
      let left: string;
      let right: string;
      if (mainFirst) {
        right = onBranch('main', 'Right');
        left = onBranch('feature', 'Left');
      } else {
        left = onBranch('feature', 'Left');
        right = onBranch('main', 'Right');
      }
      origin.git('checkout', '-q', 'main');
      origin.git('merge', '-q', '--no-ff', '-m', 'merge left', left);
      origin.git('checkout', '-q', 'feature');
      origin.git('merge', '-q', '--no-ff', '-m', 'merge right', right);
      origin.commit('more feature', { 'src/More.tsx': 'more\n' });
      const clone = cloneRepository(origin, '--branch=feature');
      clone.git('branch', '-q', 'main', 'origin/main');
      process.chdir(clone.root);
      const names = {
        [origin.root]: '<origin>',
        [clone.root]: '<clone>',
        [base]: '<base>',
        [left]: '<left>',
        [right]: '<right>',
      };
      const deps = makeDeps();

      const prepared = await prepareWorkspaceStep.run(deps, input);
      const duringBuild = clone.git('rev-parse', 'HEAD');
      if (prepared.kind !== 'continue') throw new Error(`Unexpected ${prepared.kind}`);
      await runRestoreWorkspace(deps, prepared.output.restorePoint);

      expect(
        normalize(
          {
            // In git's order, which decides what a "take the first" shortcut would pick.
            candidates: clone.git('merge-base', '--all', 'feature', 'main').split('\n'),
            mergeBase: prepared.output.mergeBase,
            duringBuild,
            afterRestore: clone.git('rev-parse', '--symbolic-full-name', 'HEAD'),
          },
          names
        )
      ).toEqual({
        candidates: listed,
        mergeBase: '<right>',
        duringBuild: '<right>',
        afterRestore: 'refs/heads/feature',
      });
    }
  );
});
