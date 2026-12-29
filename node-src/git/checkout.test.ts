import { execFileSync } from 'child_process';
import { execa } from 'execa';
import * as fc from 'fast-check';
import path from 'path';
import { describe, expect, it, vi } from 'vitest';

import TestLogger from '../lib/testLogger';
import {
  getBranch,
  getSlug,
  getUncommittedHash,
  getVersion,
  GitTimeout,
  hasPreviousCommit,
  openRepository,
} from '.';
import { fakeGit } from './gitBinary.fake';
import { createDirectory, createRepository } from './pin/repository';

const open = (cwd: string) =>
  openRepository({ log: new TestLogger(), timeout: GitTimeout.default(), cwd });

describe('getVersion', () => {
  it("drops a vendor's suffix", async () => {
    fakeGit({ '--version': { stdout: 'git version 2.39.5 (Apple Git-154)\n' } });

    expect(await getVersion(open(createDirectory()))).toBe('2.39.5');
  });
});

describe('getBranch', () => {
  it('supports git before 2.22, which has no `branch --show-current`', async () => {
    fakeGit({
      'branch --show-current': { exitCode: 129, stderr: "error: unknown option `show-current'" },
      'symbolic-ref HEAD': { stdout: 'refs/heads/main\n' },
    });

    expect(await getBranch(open(createDirectory()))).toBe('main');
  });

  it('supports git 1.7, which also has no `symbolic-ref`', async () => {
    fakeGit({
      'branch --show-current': { exitCode: 129 },
      'symbolic-ref HEAD': { exitCode: 1 },
      'rev-parse --abbrev-ref HEAD': { stdout: 'heads/main\n' },
    });

    expect(await getBranch(open(createDirectory()))).toBe('main');
  });
});

describe('hasPreviousCommit', () => {
  it('is true once HEAD has a parent', async () => {
    const repository = createRepository();
    repository.commit('first');
    expect(await hasPreviousCommit(open(repository.root))).toBe(false);

    repository.commit('second');
    expect(await hasPreviousCommit(open(repository.root))).toBe(true);
  });

  it('ignores the gpg lines of a signed commit', async () => {
    fakeGit({
      '--no-pager log -n 1 --skip=1 --format=%H': {
        stdout: [
          'gpg: Signature made Fri Oct  6 12:40:14 2023 CEST',
          'gpg:                using RSA key 4AEE18F83AFDEB23',
          "gpg: Can't check signature: No public key",
          '19b6c9c5b3d34d9fc55627fcaf8a85bd5d5e5b2a',
        ].join('\n'),
      },
    });

    expect(await hasPreviousCommit(open(createDirectory()))).toBe(true);
  });
});

// Real execa, unless a test answers for git.
vi.mock('execa', async (importOriginal) => {
  const actual = await importOriginal<typeof import('execa')>();
  return { ...actual, execa: vi.fn(actual.execa) };
});

// The slug getSlug reads from an origin remote with this URL.
const slugOf = (url: string) => {
  vi.mocked(execa).mockResolvedValueOnce({ stdout: Buffer.from(url) } as any);
  return getSlug(open(createDirectory()));
};

describe('getSlug', () => {
  it.each([
    ['https://github.com/chromaui/chromatic-cli/', 'chromaui/chromatic-cli'],
    ['https://gitlab.com/foo/bar.baz.git/', 'foo/bar.baz'],
    ['ssh://git@github.com/chromaui/chromatic-cli.git//', 'chromaui/chromatic-cli'],
    // `_git` only means Azure DevOps on its hosts
    ['https://github.com/owner/my_git_repo.git', 'owner/my_git_repo'],
    ['https://gitlab.com/group/_git/repo.git', '_git/repo'],
    ['https://dev.azure.com/org/project/_git/repo', 'project/repo'],
    ['https://org@dev.azure.com/org/project/_git/repo', 'project/repo'],
    ['git@ssh.dev.azure.com:v3/org/project/repo', 'project/repo'],
    ['https://org.visualstudio.com/DefaultCollection/project/_git/repo', 'project/repo'],
    // Azure DevOps names may contain spaces, percent-encoded
    ['https://dev.azure.com/org/My%20Project/_git/My%20Repo', 'my project/my repo'],
    ['git@ssh.dev.azure.com:v3/org/My%20Project/My%20Repo', 'my project/my repo'],
    ['https://org.visualstudio.com/My%20Project/_git/My%20Repo', 'my project/my repo'],
    ['https://dev.azure.com/org/bad%zz/_git/repo', 'bad%zz/repo'],
    // Short-form Azure DevOps URLs omit the project when it has the repository's name
    ['https://dev.azure.com/org/_git/repo', 'repo/repo'],
    ['https://org@dev.azure.com/org/_git/repo', 'repo/repo'],
    ['https://org.visualstudio.com/_git/repo', 'repo/repo'],
    ['https://org.visualstudio.com/DefaultCollection/_git/repo', 'repo/repo'],
    ['https://dev.azure.com/org/_git/My%20Repo', 'my repo/my repo'],
  ])('reads %s as %s', async (url, slug) => {
    expect(await slugOf(url)).toBe(slug);
  });

  // GitHub owner and repository names, which a dot can't start and `.git`, in any case, can't end.
  const name = fc
    .stringMatching(/^[A-Za-z0-9][A-Za-z0-9._-]{0,15}$/)
    .filter((n) => !n.toLowerCase().endsWith('.git'));
  const remote = fc.record({
    host: fc.constantFrom('github.com', 'gitlab.com', 'bitbucket.org', 'git.example.com'),
    owner: name,
    repo: name,
    form: fc.constantFrom('scp', 'https', 'ssh'),
    user: fc.constantFrom('', 'git@', 'x-access-token:ghs_abc123@'),
    suffix: fc.constantFrom('', '.git'),
    slashes: fc.constantFrom('', '/', '//', '///'),
  });

  it('reads owner/repo from any GitHub-style remote, ignoring .git and trailing slashes', async () => {
    await fc.assert(
      fc.asyncProperty(remote, async ({ host, owner, repo, form, user, suffix, slashes }) => {
        const remotePath = `${owner}/${repo}${suffix}${slashes}`;
        const url = {
          scp: `git@${host}:${remotePath}`,
          https: `https://${user}${host}/${remotePath}`,
          ssh: `ssh://git@${host}/${remotePath}`,
        }[form];
        expect(await slugOf(url)).toBe(`${owner}/${repo}`.toLowerCase());
      })
    );
  });

  it('reads the slug of the origin remote', async () => {
    const repository = createRepository();
    repository.git(
      'config',
      'remote.origin.url',
      'https://dev.azure.com/org/My%20Project/_git/My%20Repo'
    );

    expect(await getSlug(open(repository.root))).toBe('my project/my repo');
  });
});

// The hash of the files' hashes, as `git hash-object` prints them for the paths in this order.
function hashOf(root: string, paths: string[]) {
  // A sync call blocks Vitest's own timeout, so a stalled git would hang the worker.
  const options = { encoding: 'utf8', timeout: 10_000 } as const;
  const hashes = execFileSync('git', ['hash-object', ...paths], { cwd: root, ...options });
  return execFileSync('git', ['hash-object', '--stdin'], {
    input: hashes.trim(),
    ...options,
  }).trim();
}

describe('getUncommittedHash', () => {
  it('hashes only regular files, leaving out the files the CLI writes', async () => {
    const repository = createRepository();
    repository.commit('first', { 'src/staged.ts': '1\n', 'src/unstaged.ts': '1\n' });
    repository.write({ 'src/staged.ts': '2\n', 'src/unstaged.ts': '2\n' });
    repository.git('add', 'src/staged.ts');
    repository.write({
      'chromatic.log': 'log\n',
      'build-storybook.log': 'log\n',
      'chromatic-diagnostics.json': '{}\n',
      'logs/custom.log': 'log\n',
      // Not the CLI's: the CLI runs from the root, so only its files there are left out.
      'packages/ui/chromatic.log': 'log\n',
      'src/untracked.ts': '1\n',
    });
    // An untracked nested repository is a directory, which hash-object can't hash.
    repository.git('init', '-q', 'nested-repo');

    expect(await getUncommittedHash(open(repository.root), ['logs/custom.log', undefined])).toBe(
      hashOf(repository.root, [
        'src/staged.ts',
        'src/unstaged.ts',
        'packages/ui/chromatic.log',
        'src/untracked.ts',
      ])
    );
  });

  it('hashes changes anywhere, but untracked files only below the directory git runs in', async () => {
    const repository = createRepository();
    repository.commit('first', { 'packages/ui/Button.tsx': '1\n', 'src/unstaged.ts': '1\n' });
    repository.write({
      'src/unstaged.ts': '2\n',
      // `git ls-files --others` lists only the subtree it runs in (CAP-6261).
      'src/untracked.ts': '1\n',
      'packages/ui/Untracked.tsx': '1\n',
      // The CLI's own files are resolved from where it runs.
      'packages/ui/chromatic.log': 'log\n',
    });

    expect(await getUncommittedHash(open(path.join(repository.root, 'packages/ui')))).toBe(
      hashOf(repository.root, ['src/unstaged.ts', 'packages/ui/Untracked.tsx'])
    );
  });

  // Git 2.28 added `diff.relative` along with `--no-relative`, which older git rejects.
  it('lists paths from the repository root with diff.relative set, on every git version', async () => {
    const repository = createRepository();
    repository.commit('first', { 'package.json': '1', 'packages/ui/Button.tsx': '1' });
    repository.write({ 'package.json': '2', 'packages/ui/Button.tsx': '2' });
    repository.git('add', 'package.json');
    repository.git('config', 'diff.relative', 'true');

    expect(await getUncommittedHash(open(path.join(repository.root, 'packages/ui')))).toBe(
      hashOf(repository.root, ['package.json', 'packages/ui/Button.tsx'])
    );
  });
});
