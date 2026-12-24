import { describe, expect, it, vi } from 'vitest';

import TestLogger from '../../lib/testLogger';
import { prepareWorkspaceStep } from '../../tasks/prepareWorkspace';
import { runRestoreWorkspace } from '../../tasks/restoreWorkspace';
import { GitTimeout, openRepository } from '..';
import { cloneRepository, createRepository, normalize } from './repository';

// Installing stands in for the package manager by changing the lockfile, as an install can.
vi.mock('../../lib/installDependencies', () => ({
  installDependencies: vi.fn(async () => {
    const { writeFileSync } = await import('fs');
    writeFileSync('yarn.lock', 'changed by install\n');
  }),
}));

const input = { patchHeadRef: 'feature', patchBaseRef: 'main' };

const makeDeps = () => {
  const log = new TestLogger();
  const repository = openRepository({ log, timeout: GitTimeout.default() });
  return { log, options: {}, repository, report: vi.fn() } as any;
};

describe('--patch-build', () => {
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
