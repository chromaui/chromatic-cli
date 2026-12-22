import { chmodSync, existsSync, writeFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

import TestLogger from '../lib/testLogger';
import { AncestorMissingError, GitCommandError } from '../lib/turbosnap/v1/errors';
import {
  commitExists,
  commitsExist,
  findMergeBase,
  getChangedFilesSince,
  getCommit,
  getVisitedCommitDetails,
  GitTimeout,
  listCommits,
  MissingReferenceError,
  openRepository,
  Reference,
  type Repository,
  Sha,
} from '.';
import { fakeGit } from './gitBinary.fake';
import { createDirectory, createRepository } from './pin/repository';

const open = (cwd: string) =>
  openRepository({ log: new TestLogger(), timeout: GitTimeout.default(), cwd });
const sha = 'c0ffee' as Sha;
const head = Reference.from('HEAD');
// A full SHA no test repository has.
const missing = 'f'.repeat(40) as Sha;

describe('history', () => {
  it.each<[string, (repository: Repository) => Promise<unknown>]>([
    ['getChangedFilesSince', (repository) => getChangedFilesSince(repository, sha)],
    ['listCommits', (repository) => listCommits(repository, { from: [head], exclude: [sha] })],
    ['findMergeBase', (repository) => findMergeBase(repository, head, Reference.from('main'))],
  ])('%s runs git with the repository timeout', async (_, call) => {
    // A git that never answers, first on PATH, so only the timeout can end the call.
    const bin = createDirectory();
    writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nexec sleep 30\n');
    chmodSync(path.join(bin, 'git'), 0o755);
    process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
    const repository = openRepository({
      log: new TestLogger(),
      timeout: GitTimeout.fromOptions({ gitTimeout: 200 }),
      cwd: createDirectory(),
    });

    const error = await call(repository).then(
      () => expect.fail('Expected the git call to time out'),
      (error_) => error_
    );

    // getChangedFilesSince wraps the runner's error in a GitCommandError.
    const timedOut = error.name === 'GitCommandError' ? error.cause : error;
    expect(timedOut.message).toMatch(/^Git command timed out after 200ms: git /);
  });
});

describe('getCommit', () => {
  it("reads HEAD's or a revision's SHA, date and author", async () => {
    const repository = createRepository();
    const first = repository.commit('first');
    const second = repository.commit('second');

    expect(await getCommit(open(repository.root))).toEqual({
      commit: second,
      committedAt: repository.committedAt(second),
      committerEmail: 'pin@example.com',
      committerName: 'Pin Tester',
    });
    expect(await getCommit(open(repository.root), first)).toMatchObject({ commit: first });
  });

  it('ignores the gpg lines of a signed commit', async () => {
    fakeGit({
      '--no-pager log -n 1 --format=%H ## %ct ## %ae ## %an': {
        stdout: [
          'gpg: Signature made Fri Oct  6 12:40:14 2023 CEST',
          "gpg: Can't check signature: No public key",
          '19b6c9c5b3d34d9fc55627fcaf8a85bd5d5e5b2a ## 1696588814 ## info@example.com ## Gert',
        ].join('\n'),
      },
    });

    expect(await getCommit(open(createDirectory()))).toEqual({
      commit: '19b6c9c5b3d34d9fc55627fcaf8a85bd5d5e5b2a',
      committedAt: 1_696_588_814_000,
      committerEmail: 'info@example.com',
      committerName: 'Gert',
    });
  });

  it('passes a branch from the environment to git as one argument, never as an option', async () => {
    const repository = createRepository();
    repository.commit('first');
    const markers = createDirectory();
    const marker = (name: string) => path.join(markers, name);

    // A valid branch name, so it can arrive through GITHUB_HEAD_REF.
    await expect(
      getCommit(
        open(repository.root),
        `evil$(touch\${IFS}${marker('substitution')});echo>${marker('redirect')}`
      )
    ).rejects.toThrow(/ambiguous argument 'evil\$\(touch/);
    await expect(getCommit(open(repository.root), `--output=${marker('output')}`)).rejects.toThrow(
      'Invalid revision'
    );
    expect(
      ['substitution', 'redirect', 'output'].filter((name) => existsSync(marker(name)))
    ).toEqual([]);
  });
});

describe('commitExists and commitsExist', () => {
  it('find the commits the repository has, matching short SHAs by position', async () => {
    const repository = createRepository();
    const first = repository.commit('first') as Sha;
    const tree = repository.git('rev-parse', 'HEAD^{tree}') as Sha;
    const opened = open(repository.root);

    expect(await commitExists(opened, first)).toBe(true);
    expect(await commitExists(opened, missing)).toBe(false);
    // Git prints the short SHA back as its full SHA, so matching by text would miss it.
    expect(await commitsExist(opened, [missing, first.slice(0, 7) as Sha, tree])).toEqual(
      new Set([first.slice(0, 7)])
    );
  });

  it("don't run git for values that aren't SHAs, or for no commits", async () => {
    const git = fakeGit({});
    const marker = path.join(createDirectory(), 'marker');
    const opened = open(createDirectory());

    expect(await commitExists(opened, `$(touch ${marker})` as Sha)).toBe(false);
    await expect(getChangedFilesSince(opened, `--output=${marker}` as Sha)).rejects.toThrow(
      AncestorMissingError
    );
    expect(await commitsExist(opened, [])).toEqual(new Set());
    expect(git.calls()).toEqual([]);
    expect(existsSync(marker)).toBe(false);
  });

  it.each([
    ['returns another number of lines', { stdout: `${'a'.repeat(40)} commit 284` }],
    ['fails', { exitCode: 128, stderr: 'fatal: unable to fetch' }],
  ])('commitsExist checks commits one at a time when the batch call %s', async (_, answer) => {
    fakeGit({
      'cat-file --batch-check': { ...answer, readsStdin: true },
      'cat-file -e bbb^{commit}': {},
      'cat-file -e aaa^{commit}': { exitCode: 1 },
    });

    // By position, the single line would wrongly mark `aaa` as existing.
    expect(await commitsExist(open(createDirectory()), ['aaa', 'bbb'] as Sha[])).toEqual(
      new Set(['bbb'])
    );
  });
});

describe('listCommits', () => {
  it('lists commits from some revisions and not others, however many there are', async () => {
    const repository = createRepository();
    const first = repository.commit('first') as Sha;
    const second = repository.commit('second') as Sha;
    const third = repository.commit('third') as Sha;
    const opened = open(repository.root);
    // 60,000 revisions of 41 bytes each don't fit on Windows' or Linux's command line.
    const many = (revision: Sha | Reference) => Array.from({ length: 60_000 }, () => revision);

    expect(await listCommits(opened, { from: [head], exclude: many(first) })).toEqual([
      third,
      second,
    ]);
    // `<sha>^@` excludes the commit's parents, so a commit that is an ancestor of another drops out.
    expect(
      await listCommits(opened, {
        from: [...many(third), first],
        exclude: many(Reference.from(`${third}^@`)),
      })
    ).toEqual([third]);
  });
});

// `main` and `feature`, each a commit past the commit they share.
function branches() {
  const repository = createRepository();
  repository.commit('common');
  repository.git('checkout', '-q', '-b', 'feature');
  const feature = repository.commit('feature');
  repository.git('checkout', '-q', 'main');
  const main = repository.commit('main');
  return { repository, feature, main };
}

describe('findMergeBase', () => {
  it('picks one of several merge bases', async () => {
    const { repository, feature, main } = branches();
    // A criss-cross merge: each branch merges the other's commit, so both commits are merge bases.
    repository.git('merge', '-q', '--no-ff', '-m', 'merge feature', feature);
    repository.git('checkout', '-q', 'feature');
    repository.git('merge', '-q', '--no-ff', '-m', 'merge main', main);

    expect([feature, main]).toContain(
      await findMergeBase(open(repository.root), 'feature' as Reference, 'main' as Reference)
    );
  });

  it('finds none when the refs share no history', async () => {
    const { repository } = branches();
    repository.git('checkout', '-q', '--orphan', 'unrelated');
    repository.commit('unrelated');

    expect(
      await findMergeBase(open(repository.root), 'unrelated' as Reference, 'main' as Reference)
    ).toBeUndefined();
  });

  it('names the ref git cannot find, after a warning about the other one', async () => {
    const { repository } = branches();
    repository.git('tag', 'main', 'feature');

    await expect(
      findMergeBase(open(repository.root), 'gone' as Reference, 'main' as Reference)
    ).rejects.toMatchObject({
      name: 'MissingReferenceError',
      message: "Git can't find 'gone'",
      kind: 'missing-reference',
      command: ['git', 'merge-base', '--all', 'gone', 'main'],
      ref: 'gone',
    });
  });

  it('rethrows any other git failure, even when a ref holds the diagnostic', async () => {
    fakeGit({
      'merge-base --all Not a valid object name main': {
        exitCode: 128,
        stderr: 'fatal: bad object deadbeef',
      },
    });

    await expect(
      findMergeBase(
        open(createDirectory()),
        'Not a valid object name' as Reference,
        'main' as Reference
      )
    ).rejects.toThrow('fatal: bad object deadbeef');
  });

  it('does not let a --patch-build branch run commands or pass options to git', async () => {
    const { repository } = branches();
    const marker = path.join(createDirectory(), 'marker');
    const opened = open(repository.root);

    for (const [headReference, baseReference] of [
      [`--output=${marker}`, 'HEAD'],
      ['HEAD', `--output=${marker}`],
    ]) {
      await expect(
        findMergeBase(opened, headReference as Reference, baseReference as Reference)
      ).rejects.toThrow('Invalid revision');
    }
    // git reads it as one ref it can't resolve.
    await expect(
      findMergeBase(opened, `main;touch ${marker};#` as Reference, head)
    ).rejects.toThrow(MissingReferenceError);
    expect(existsSync(marker)).toBe(false);
  });
});

describe('getChangedFilesSince', () => {
  it('lists changes since a commit from the repository root, with diff.relative set', async () => {
    const repository = createRepository();
    const base = repository.commit('base', { 'package.json': '1', 'packages/ui/Button.tsx': '1' });
    repository.write({ 'package.json': '2', 'packages/ui/Button.tsx': '2' });
    repository.git('add', 'package.json');
    repository.git('config', 'diff.relative', 'true');

    expect(
      await getChangedFilesSince(open(path.join(repository.root, 'packages/ui')), base as Sha)
    ).toEqual(['package.json', 'packages/ui/Button.tsx']);
  });

  it('throws AncestorMissingError for a commit git reports as a bad object', async () => {
    const repository = createRepository();
    repository.commit('first');

    await expect(getChangedFilesSince(open(repository.root), missing)).rejects.toMatchObject({
      name: AncestorMissingError.name,
      commit: missing,
      cause: { message: expect.stringContaining('bad object') },
    });
  });

  it('throws GitCommandError for any other failure', async () => {
    const repository = createRepository();
    repository.commit('first');

    const error = await getChangedFilesSince(open(repository.root), sha).catch((error_) => error_);

    expect(error).toBeInstanceOf(GitCommandError);
    expect(error.cause.message).toContain('unknown revision');
  });
});

describe('getVisitedCommitDetails', () => {
  it("reads each commit's parents, and whether its subject looks like a squash merge", async () => {
    const repository = createRepository();
    const root = repository.commit('Initial commit') as Sha;
    repository.git('checkout', '-q', '-b', 'feature');
    const feature = repository.commit('Fix bug (#10)') as Sha;
    repository.git('checkout', '-q', 'main');
    repository.git(
      'merge',
      '-q',
      '--no-ff',
      '-m',
      'Merge pull request #42 from org/branch',
      feature
    );
    const merge = repository.git('rev-parse', 'HEAD') as Sha;

    expect(await getVisitedCommitDetails(open(repository.root), [merge, feature, root])).toEqual([
      { commit: merge, parentCommits: [root, feature], isProbableSquashMerge: false },
      { commit: feature, parentCommits: [root], isProbableSquashMerge: true },
      { commit: root, parentCommits: [], isProbableSquashMerge: false },
    ]);
  });

  it('passes the commits on stdin, so any number of them fits', async () => {
    const git = fakeGit({
      'log --no-walk=unsorted --stdin --format=%H%x00%P%x00%s%x00': { readsStdin: true },
    });
    const commits = Array.from({ length: 50_000 }, (_, index) =>
      index.toString(16).padStart(40, '0')
    ) as Sha[];

    expect(await getVisitedCommitDetails(open(createDirectory()), commits)).toEqual([]);
    expect(git.calls()).toEqual([
      {
        args: ['log', '--no-walk=unsorted', '--stdin', '--format=%H%x00%P%x00%s%x00'],
        stdin: commits.join('\n'),
      },
    ]);
  });

  it('returns nothing, without failing, when there are no commits or git fails', async () => {
    const repository = createRepository();
    repository.commit('first');

    expect(await getVisitedCommitDetails(open(repository.root), [])).toEqual([]);
    expect(await getVisitedCommitDetails(open(repository.root), [missing])).toEqual([]);
  });
});
