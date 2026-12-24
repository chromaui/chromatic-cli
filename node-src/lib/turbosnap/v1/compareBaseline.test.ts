import { DepGraphBuilder } from '@snyk/dep-graph';
import { describe, expect, it } from 'vitest';

import TestLogger from '../../testLogger';
import { copyMockProject } from '../../testUtilities';
import { compareBaseline } from './compareBaseline';
import { getDependencies } from './getDependencies';

// A project that depends directly on each package, at the version given.
function graph(dependencies: Record<string, string>) {
  const builder = new DepGraphBuilder({ name: 'yarn' }, { name: 'app', version: '1.0.0' });
  for (const [name, version] of Object.entries(dependencies)) {
    const nodeId = `${name}@${version}`;
    builder.addPkgNode({ name, version }, nodeId).connectDep(builder.rootNodeId, nodeId);
  }
  return builder.build();
}

const shared = { react: '16.14.0', 'react-dom': '16.14.0' };

describe('compareBaseline', () => {
  it.each([
    {
      change: 'changed',
      head: { ...shared, 'react-async': '10.0.1' },
      base: { ...shared, 'react-async': '9.0.0' },
      expected: ['react-async'],
    },
    {
      change: 'added',
      head: { ...shared, 'react-async': '9.0.0' },
      base: shared,
      expected: ['react-async'],
    },
    {
      change: 'removed',
      head: shared,
      base: { ...shared, 'react-async': '9.0.0' },
      expected: ['react-async'],
    },
    { change: 'no', head: shared, base: shared, expected: [] },
  ])('finds $change dependency names', async ({ head, base, expected }) => {
    expect(await compareBaseline(graph(head), graph(base))).toEqual(new Set(expected));
  });

  it('finds the changed dependency names between two yarn berry lock files', async () => {
    const ctx: any = { log: new TestLogger() };
    const parse = (name: string) =>
      getDependencies(ctx, {
        rootPath: copyMockProject(`dependencyChanges/${name}`),
        manifestPath: 'package.json',
        lockfilePath: 'yarn.lock',
      });

    const baselineChanges = await compareBaseline(await parse('berry'), await parse('berry-chalk'));

    // berry-chalk's manifest also asks for chalk 5.3.0 and cross-spawn ^7.0.3, but its
    // `resolutions` keep chalk at ^4.1.2 and cross-spawn still resolves to 7.0.3, so only husky
    // changes version.
    expect(baselineChanges).toEqual(new Set(['husky']));
  });
});
