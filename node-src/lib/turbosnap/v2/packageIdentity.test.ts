import { symlinkSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

import TestLogger from '../../testLogger';
import { temporaryDirectory, write } from './__fixtures__/temporaryDisk';
import { hashInstalledPackages } from './packageIdentity';
import { realProjectFiles } from './projectFiles';

function identity(input: string): string {
  return input;
}

describe('hashInstalledPackages', () => {
  // Runs on a real disk, because what tells a workspace package from an installed one is where its
  // symlink leads.
  it('hashes an installed package whole and leaves a linked workspace package to its files', async () => {
    const root = temporaryDirectory();
    write(root, 'node_modules/library/package.json', '{"version":"1.0.0"}');
    write(root, 'node_modules/library/index.js');
    write(root, 'packages/shared/package.json', '{"version":"1.0.0"}');
    write(root, 'packages/shared/index.js');
    symlinkSync(path.join(root, 'packages/shared'), path.join(root, 'node_modules/shared'));

    const hashes = await hashInstalledPackages(
      ['./node_modules/library', './node_modules/shared'],
      {
        projectRoot: root,
        gitRoot: root,
        untraced: [],
        projectFiles: realProjectFiles({ log: new TestLogger(), options: {} }),
      },
      identity
    );

    expect([...hashes.keys()]).toEqual(['./node_modules/library']);
  });
});
