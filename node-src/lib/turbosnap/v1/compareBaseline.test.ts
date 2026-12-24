import { describe, expect, it } from 'vitest';

import TestLogger from '../../testLogger';
import { copyMockProject } from '../../testUtilities';
import { compareBaseline } from './compareBaseline';
import { getDependencies } from './getDependencies';

const getContext: any = (baselineCommits: string[]) => ({
  log: new TestLogger(),
  git: { baselineCommits },
});

async function getMockedDependencies(headName: string, baseName: string) {
  const ctx = getContext();
  return {
    head: await getDependencies(ctx, {
      rootPath: copyMockProject(`dependencyChanges/${headName}`),
      manifestPath: 'package.json',
      lockfilePath: 'yarn.lock',
    }),
    base: await getDependencies(ctx, {
      rootPath: copyMockProject(`dependencyChanges/${baseName}`),
      manifestPath: 'package.json',
      lockfilePath: 'yarn.lock',
    }),
  };
}

// Each test parses two lock files of 500 to 770 KB, which can take over 20 s on a busy runner.
describe('compareBaseline', { timeout: 60_000 }, () => {
  it('finds changed dependency names', async () => {
    const { head, base } = await getMockedDependencies('react-async-10', 'react-async-9');
    const baselineChanges = await compareBaseline(head, base);

    expect(baselineChanges).toEqual(new Set(['react-async']));
  });

  it('finds added dependency names', async () => {
    const { head, base } = await getMockedDependencies('react-async-9', 'plain');
    const baselineChanges = await compareBaseline(head, base);

    expect(baselineChanges).toEqual(new Set(['react-async']));
  });

  it('finds removed dependency names', async () => {
    const { head, base } = await getMockedDependencies('plain', 'react-async-9');
    const baselineChanges = await compareBaseline(head, base);

    expect(baselineChanges).toEqual(new Set(['react-async']));
  });

  it('finds nothing given identical files', async () => {
    const { head, base } = await getMockedDependencies('plain', 'plain');
    const baselineChanges = await compareBaseline(head, base);

    expect(baselineChanges).toEqual(new Set());
  });

  it('runs the manifest check on yarn berry lock files successfully', async () => {
    const { head, base } = await getMockedDependencies('berry', 'berry');
    const baselineChanges = await compareBaseline(head, base);

    expect(baselineChanges).toEqual(new Set());
  });

  it('does not find yarn berry changed dependency name for set resolution', async () => {
    const { head, base } = await getMockedDependencies('berry', 'berry-chalk');
    const baselineChanges = await compareBaseline(head, base);

    expect(baselineChanges).toEqual(new Set(['husky']));
  });
});
