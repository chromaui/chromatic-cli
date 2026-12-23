/**
 * Pins the kinds of `GitError` the gitInfo step meets in a real repository: each of the six here
 * exits 255 and prints the box, and Sentry groups each by its kind. Only `not-installed` stays out
 * of Sentry, and only when git is missing rather than the folder it runs in. `missing-reference`
 * and `failed` are pinned where the CLI meets them, in sites.workspace.test.ts: `prepareWorkspace`
 * turns a missing reference into a user failure that exits 103, so no `missing-reference` GitError
 * reaches Sentry today.
 */
import './environment';
import '../../errorMonitoring';

import { mkdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { describe, expect, it, vi } from 'vitest';

import { GitTimeout, openRepository } from '../../git';
import { git } from './__fixtures__/project';
import { type BuildRow, runBuild } from './run';

vi.mock('@sentry/node', (importOriginal) =>
  import('./sentry').then((pin) => pin.recordingSentry(importOriginal))
);
vi.mock('node-fetch', (importOriginal) =>
  import('./run').then((pin) => pin.fakeIndex(importOriginal))
);
vi.mock('../../renderer/steps', (importOriginal) =>
  import('./run').then((pin) => pin.rowSteps(importOriginal))
);
vi.mock('../../lib/checkForUpdates', () => ({ default: vi.fn() }));

describe('GitError kinds, through gitInfo', () => {
  it.each<[string, Omit<BuildRow, 'steps'>, RegExp, string[]]>([
    [
      'not-a-repository: a project outside a git repository',
      {},
      /^GitError: /,
      ['GitError [git-not-a-repository, git rev-parse]'],
    ],
    [
      'no-commits: a repository with no commits',
      { prepare: (_, directory) => git(directory, 'init') },
      /^GitError: /,
      ['GitError [git-no-commits, git log]'],
    ],
    [
      'not-installed: no git on PATH, kept out of Sentry by the mark the runner adds',
      { repository: true, variables: { PATH: '/nonexistent' } },
      /^GitError: /,
      [],
    ],
    [
      // The runner calls it not-installed, as for a missing git, but Sentry still gets it, because
      // a missing cwd may be our bug. A behavior PR could give it a kind of its own.
      'missing cwd: a git command run in a folder that is gone fails as not-installed, and is reported',
      {
        repository: true,
        prepare: (ctx, directory) => {
          const cwd = path.join(directory, 'missing');
          ctx.repository = openRepository({ log: ctx.log, timeout: GitTimeout.default(), cwd });
        },
      },
      /^GitError: /,
      [expect.stringMatching(/^GitError \[git-not-installed, git /)],
    ],
    [
      // execa names the folder only when it isn't the process's current directory, which Node
      // caches, so only the runner, as git fails, can tell this from a missing git.
      'missing cwd: git run in the current directory after it was deleted is reported too',
      {
        repository: true,
        // A log by its full path, which the logger opens after this, so only git meets the
        // deleted folder.
        options: { logFile: path.join(tmpdir(), 'chromatic-pin-deleted-cwd.log') },
        prepare: (_, directory) => {
          const gone = path.join(directory, 'gone');
          mkdirSync(gone);
          process.chdir(gone);
          // Node caches the current directory once it is read, as the CLI reads it before git runs.
          process.cwd();
          rmSync(gone, { recursive: true });
        },
      },
      /^GitError: /,
      [expect.stringMatching(/^GitError \[git-not-installed, git /)],
    ],
    [
      'timeout: a git command that outlasts gitTimeout',
      { repository: true, options: { gitTimeout: 1 } },
      /^GitError: /,
      // Whichever command the 1ms limit stops first, usually `git --version`.
      [expect.stringMatching(/^GitError \[git-timeout, git /)],
    ],
  ])('%s', async (_, row, thrown, sentry) => {
    const outcome = await runBuild({ ...row, steps: ['gitInfo'] });
    expect(outcome).toEqual({
      thrown: expect.stringMatching(thrown),
      exitCode: 255,
      sentry,
      print: 'box',
      onTaskError: true,
    });
  });
});
