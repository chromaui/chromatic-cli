import { describe, expect, it, vi } from 'vitest';

import { GitTimeout, openRepository } from '../../../git';
import * as runner from '../../../git/runner';
import { ctx, log, mockGitShow } from './__fixtures__/packageFiles';
import { findChangedPackageFiles } from './findChangedPackageFiles';

// Below readFileAt, so the tests see each `git show` its concurrency limit lets through.
vi.mock('../../../git/runner');

const runGit = vi.mocked(runner.runGit);
const mockFileContents = mockGitShow(runGit);

describe('findChangedPackageFiles', () => {
  it('returns empty array when there are no changed package files', async () => {
    expect(await findChangedPackageFiles(ctx, [])).toStrictEqual([]);
  });

  it('returns empty array when there are package files with no changed dependencies', async () => {
    mockFileContents({
      'package.json': { A: { dependencies: { a: '1' } }, HEAD: { dependencies: { a: '1' } } },
    });

    expect(
      await findChangedPackageFiles(ctx, [{ commit: 'A', changedFiles: ['package.json'] }])
    ).toStrictEqual([]);
  });

  it('returns array with single item when there is one dependency-changed package file', async () => {
    mockFileContents({
      'package.json': { A: { dependencies: { a: '1' } }, HEAD: { dependencies: { a: '2' } } },
    });

    expect(
      await findChangedPackageFiles(ctx, [{ commit: 'A', changedFiles: ['package.json'] }])
    ).toStrictEqual(['package.json']);
  });

  it('returns array with multilple items when there are multiple dependency-changed package files', async () => {
    mockFileContents({
      'package.json': { A: { dependencies: { a: '1' } }, HEAD: { dependencies: { a: '2' } } },
      'src/another/package.json': {
        A: { dependencies: { b: '3' } },
        HEAD: { dependencies: { b: '4' } },
      },
    });

    expect(
      await findChangedPackageFiles(ctx, [
        { commit: 'A', changedFiles: ['package.json', 'src/another/package.json'] },
      ])
    ).toStrictEqual(['package.json', 'src/another/package.json']);
  });

  it('returns array with single item when there are multiple package files but only one has dependency changes', async () => {
    mockFileContents({
      // same deps
      'package.json': { A: { dependencies: { a: '1' } }, HEAD: { dependencies: { a: '1' } } },
      // different deps
      'src/another/package.json': {
        A: { dependencies: { b: '3' } },
        HEAD: { dependencies: { b: '4' } },
      },
    });

    expect(
      await findChangedPackageFiles(ctx, [
        { commit: 'A', changedFiles: ['package.json', 'src/another/package.json'] },
      ])
    ).toStrictEqual(['src/another/package.json']);
  });

  it('returns item when last baseline commit has the package dependency change', async () => {
    mockFileContents({
      'package.json': {
        A: { dependencies: { a: '2' } },
        B: { dependencies: { a: '1' } },
        HEAD: { dependencies: { a: '2' } },
      },
    });

    expect(
      await findChangedPackageFiles(ctx, [
        { commit: 'A', changedFiles: [] },
        { commit: 'B', changedFiles: ['package.json'] },
      ])
    ).toStrictEqual(['package.json']);
  });

  it('returns item when first baseline commit has the package dependency change', async () => {
    mockFileContents({
      'package.json': {
        A: { dependencies: { a: '1' } },
        B: { dependencies: { a: '2' } },
        HEAD: { dependencies: { a: '2' } },
      },
    });

    expect(
      await findChangedPackageFiles(ctx, [
        { commit: 'A', changedFiles: ['package.json'] },
        { commit: 'B', changedFiles: [] },
      ])
    ).toStrictEqual(['package.json']);
  });

  it('dedupes when both commits have the same file as package dependency change', async () => {
    mockFileContents({
      'package.json': {
        A: { dependencies: { a: '1' } },
        B: { dependencies: { a: '1' } },
        HEAD: { dependencies: { a: '2' } },
      },
    });

    expect(
      await findChangedPackageFiles(ctx, [
        { commit: 'A', changedFiles: ['package.json'] },
        { commit: 'B', changedFiles: ['package.json'] },
      ])
    ).toStrictEqual(['package.json']);
  });

  it('runs at most 2 git show at once and reads each HEAD file once', async () => {
    const files = ['package.json', 'a/package.json', 'b/package.json'];
    const commits = ['A', 'B', 'C', 'D'];
    let running = 0;
    let maxRunning = 0;
    const reads: string[] = [];
    runGit.mockImplementation(async (_, input) => {
      const key = input[2];
      reads.push(key);
      running++;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running--;
      const [commit, fileName] = key.split(':');
      const dependencyRange = commit === 'HEAD' || fileName === 'b/package.json' ? '2' : '1';
      // `version` differs on every commit, so only the dependency range decides the result.
      return JSON.stringify({ version: commit, dependencies: { x: dependencyRange } });
    });

    expect(
      await findChangedPackageFiles(
        ctx,
        commits.map((commit) => ({ commit, changedFiles: files }))
      )
    ).toStrictEqual(['package.json', 'a/package.json']);
    expect(maxRunning).toBe(2);
    expect(reads.filter((key) => key.startsWith('HEAD:')).sort()).toStrictEqual(
      files.map((file) => `HEAD:${file}`).sort()
    );
    expect(reads).toHaveLength(commits.length * files.length + files.length);
  });

  it("gives each repository its own 2 git show, so one build doesn't wait on another", async () => {
    let running = 0;
    let maxRunning = 0;
    runGit.mockImplementation(async () => {
      running++;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running--;
      return '{}';
    });
    const changes = ['A', 'B', 'C'].map((commit) => ({ commit, changedFiles: ['package.json'] }));
    await Promise.all(
      ['first', 'second'].map(() =>
        findChangedPackageFiles(
          { repository: openRepository({ log, timeout: GitTimeout.default() }) },
          changes
        )
      )
    );
    expect(maxRunning).toBe(4);
  });

  it('considers the file changed if it fails to parse', async () => {
    mockFileContents({
      'package.json': {
        A: null,
        HEAD: { dependencies: { a: '2' } },
      },
    });

    expect(
      await findChangedPackageFiles(ctx, [{ commit: 'A', changedFiles: ['package.json'] }])
    ).toStrictEqual(['package.json']);
  });
});
