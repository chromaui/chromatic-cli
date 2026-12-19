import { describe, expect, expectTypeOf, it } from 'vitest';

import TestLogger from '../lib/testLogger';
import {
  checkoutMergeBase,
  describeCheckout,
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
      const facts = await describeCheckout(repository, { facts: { commit: 'required' } });
      return facts.commit.commit;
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
