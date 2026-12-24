import path from 'path';
import { describe, expect, it } from 'vitest';

import TestLogger from '../lib/testLogger';
import { getUntrackedPaths, GitTimeout, NoTrackedFilesError, openRepository } from '.';
import { createRepository } from './pin/repository';

const open = (cwd: string) =>
  openRepository({ log: new TestLogger(), timeout: GitTimeout.default(), cwd });

describe('getUntrackedPaths', () => {
  it('answers by absolute path, covering everything under a wholly untracked directory', async () => {
    const repository = createRepository();
    repository.commit('first', { 'src/Button.tsx': 'button', '.gitignore': 'node_modules\n' });
    repository.write({
      'generated/schema.ts': '1',
      'generated/deep/schema.ts': '1',
      'debug.log': '1',
      'node_modules/react/index.js': '1',
    });
    const inRoot = (file: string) => path.join(repository.root, file);

    const untracked = await getUntrackedPaths(open(repository.root));

    expect(untracked.has(inRoot('generated/schema.ts'))).toBe(true);
    expect(untracked.has(inRoot('generated/deep/schema.ts'))).toBe(true);
    expect(untracked.has(inRoot('debug.log'))).toBe(true);
    // Ignored files are untracked too.
    expect(untracked.has(inRoot('node_modules/react/index.js'))).toBe(true);

    expect(untracked.has(inRoot('src/Button.tsx'))).toBe(false);
    expect(untracked.has(inRoot('generated-docs/index.md'))).toBe(false);
    expect(untracked.has(path.join(path.dirname(repository.root), 'generated/schema.ts'))).toBe(
      false
    );
  });

  it('lists the whole repository when run from a package directory', async () => {
    const repository = createRepository();
    repository.commit('first', { 'packages/ui/package.json': '{}' });
    repository.write({ 'generated/schema.ts': '1', 'packages/ui/build-info.json': '1' });
    const inRoot = (file: string) => path.join(repository.root, file);

    const untracked = await getUntrackedPaths(open(inRoot('packages/ui')));

    expect(untracked.has(inRoot('generated/schema.ts'))).toBe(true);
    expect(untracked.has(inRoot('packages/ui/build-info.json'))).toBe(true);
  });

  it('answers false for the repository root and the folder above it, even when scoped', async () => {
    const repository = createRepository();
    repository.commit('first', { 'src/Button.tsx': 'button' });
    repository.write({ 'generated/schema.ts': '1' });
    const schema = path.join(repository.root, 'generated/schema.ts');

    const untracked = await getUntrackedPaths(open(repository.root), [schema]);

    expect(untracked.has(schema)).toBe(true);
    expect(untracked.has(repository.root)).toBe(false);
    expect(untracked.has(path.dirname(repository.root))).toBe(false);
  });

  it('reports nothing when nothing is untracked', async () => {
    const repository = createRepository();
    repository.commit('first', { 'src/Button.tsx': 'button' });

    const untracked = await getUntrackedPaths(open(repository.root));

    expect(untracked.has(path.join(repository.root, 'src/Button.tsx'))).toBe(false);
  });

  it('refuses to list when git tracks no files', async () => {
    const repository = createRepository();
    repository.commit('empty');
    repository.write({ 'src/Button.tsx': 'button' });

    await expect(getUntrackedPaths(open(repository.root))).rejects.toThrow(NoTrackedFilesError);
  });
});
