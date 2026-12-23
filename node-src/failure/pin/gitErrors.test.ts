/**
 * Pins the kinds of `GitError` the gitInfo step meets in a real repository: each of the four here
 * exits 255 and prints the box, and Sentry groups each by its kind. Only `not-installed` stays out
 * of Sentry. `missing-reference` and `failed` are pinned where the CLI meets them, in
 * sites.workspace.test.ts: `prepareWorkspace` turns a missing reference into a user failure that
 * exits 103, so no `missing-reference` GitError reaches Sentry today.
 */
import './environment';
import '../../errorMonitoring';

import { describe, expect, it, vi } from 'vitest';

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
      'not-installed: no git on PATH, kept out of Sentry by markNotOurBug in the runner',
      { repository: true, variables: { PATH: '/nonexistent' } },
      /^GitError: /,
      [],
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
