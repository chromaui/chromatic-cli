import { execFileSync } from 'child_process';
import { describe, expect, it } from 'vitest';

import TestLogger from '../lib/testLogger';
import {
  getCloneDepth,
  getCloneFilter,
  getCommittedFileCount,
  getNumberOfCommitters,
  getRepositoryCreationDate,
  getShallowBoundaryCommits,
  getStorybookCreationDate,
} from './metadataFacts';
import { cloneRepository, createRepository } from './pin/repository';
import { GitTimeout, openRepository } from './repository';

const open = (cwd: string) =>
  openRepository({ log: new TestLogger(), timeout: GitTimeout.default(), cwd });

describe('getRepositoryCreationDate', () => {
  it('reads the date of the first commit', async () => {
    const repository = createRepository();
    const first = repository.commit('first');
    repository.commit('second');

    expect(await getRepositoryCreationDate(open(repository.root))).toEqual(
      new Date(repository.committedAt(first))
    );
  });
});

describe('getStorybookCreationDate', () => {
  it('reads the date of the first commit with the config directory, .storybook by default', async () => {
    const repository = createRepository();
    repository.commit('first', { 'README.md': 'hi\n' });
    const storybook = repository.commit('storybook', { '.storybook/main.js': '1\n' });
    const special = repository.commit('special', { 'special-config-dir/main.js': '1\n' });
    repository.commit('later', { '.storybook/main.js': '2\n' });

    expect(await getStorybookCreationDate(open(repository.root))).toEqual(
      new Date(repository.committedAt(storybook))
    );
    expect(await getStorybookCreationDate(open(repository.root), 'special-config-dir')).toEqual(
      new Date(repository.committedAt(special))
    );
  });

  it('is undefined when no commit has the config directory', async () => {
    const repository = createRepository();
    repository.commit('first', { 'README.md': 'hi\n' });

    expect(await getStorybookCreationDate(open(repository.root))).toBeUndefined();
  });
});

describe('getNumberOfCommitters', () => {
  it('counts the authors of the last 6 months', async () => {
    const repository = createRepository();
    // The fixture dates its commits in January 2026, so these are dated now instead.
    for (const name of ['Ada', 'Grace', 'Ada']) {
      execFileSync(
        'git',
        [
          '-c',
          `user.name=${name}`,
          '-c',
          'user.email=a@example.com',
          '-c',
          'commit.gpgsign=false',
          'commit',
          '-q',
          '--allow-empty',
          '-m',
          name,
        ],
        // A sync call blocks Vitest's own timeout, so a stalled git would hang the worker.
        { cwd: repository.root, timeout: 10_000 }
      );
    }

    expect(await getNumberOfCommitters(open(repository.root))).toBe(2);
  });
});

describe('getCommittedFileCount', () => {
  it('counts committed files whose names hold a match, with either case of its first letter', async () => {
    const repository = createRepository();
    repository.commit('files', {
      'src/HomePage.tsx': '1',
      'src/page.js': '1',
      'src/Screen.jsx': '1',
      'src/screen.css': '1',
      'src/other.ts': '1',
    });
    // Untracked files don't count.
    repository.write({ 'src/NewPage.tsx': '1' });

    expect(
      await getCommittedFileCount(
        open(repository.root),
        ['page', 'screen'],
        ['js', 'jsx', 'ts', 'tsx']
      )
    ).toBe(3);
  });
});

describe('getCloneDepth and getShallowBoundaryCommits', () => {
  it('describe a full clone', async () => {
    const repository = createRepository();
    repository.commit('first');

    expect(await getCloneDepth(open(repository.root))).toBe('full');
    expect(await getShallowBoundaryCommits(open(repository.root))).toEqual([]);
  });

  it('describe a shallow clone and the commits it has no parents of', async () => {
    const origin = createRepository();
    origin.commit('first');
    const second = origin.commit('second');
    const clone = cloneRepository(origin, '--depth=1');

    expect(await getCloneDepth(open(clone.root))).toBe('shallow');
    expect(await getShallowBoundaryCommits(open(clone.root))).toEqual([second]);
  });
});

describe('getCloneFilter', () => {
  it.each([
    ['blob:none', 'blobless'],
    ['tree:0', 'treeless'],
    ['blob:limit=1k', 'full'],
    [undefined, 'full'],
  ])('reads partialclonefilter %s as %s', async (filter, expected) => {
    const repository = createRepository();
    if (filter) repository.git('config', 'remote.origin.partialclonefilter', filter);

    expect(await getCloneFilter(open(repository.root))).toBe(expected);
  });
});
