import '../../errorMonitoring';

import * as Sentry from '@sentry/node';
import { chmodSync, writeFileSync } from 'fs';
import path from 'path';
import stripAnsi from 'strip-ansi';
import { describe, expect, it, vi } from 'vitest';

import { getGitInfo } from '../..';
import TestLogger from '../../lib/testLogger';
import { GitInfoInput, gitInfoStep } from '../../tasks/gitInfo';
import { GitTimeout, openRepository } from '..';
import {
  createDirectory,
  createRepository,
  fakeIndex,
  normalize,
  TestRepository,
} from './repository';

const input: GitInfoInput = {
  fromCI: false,
  interactive: false,
  isLocalBuild: false,
  onlyChanged: true,
  turboSnapByDefault: false,
};

/**
 * A repository with commits on `main` and a `feature` branch off it, checked out on `feature`, with
 * a GitHub remote.
 *
 * @returns The repository and the names its commits normalize to.
 */
function featureBranch() {
  const repository = createRepository();
  const base = repository.commit('base', {
    'package.json': '{"name":"my-app"}\n',
    'src/Button.tsx': 'export const Button = 1;\n',
  });
  repository.git('checkout', '-q', '-b', 'feature');
  const feature = repository.commit('feature', { 'src/Button.tsx': 'export const Button = 2;\n' });
  repository.git('remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  process.chdir(repository.root);
  return { repository, base, feature };
}

const names = (repository: TestRepository, commits: Record<string, string>) => ({
  [repository.root]: '<repo>',
  // The task records git's version, which differs between machines, without a suffix such as
  // Apple's "(Apple Git-154)".
  [repository
    .git('--version')
    .replace('git version ', '')
    .replace(/\s*\(.*\)/, '')]: '<git version>',
  ...Object.fromEntries(Object.entries(commits).map(([name, sha]) => [sha, `<${name}>`])),
});

const gather = async (
  client: any,
  overrides: Partial<GitInfoInput> = {},
  options: Record<string, unknown> = {}
) => {
  const log = new TestLogger();
  const result = await gitInfoStep.run(
    {
      log,
      client,
      repository: openRepository({ log, timeout: GitTimeout.fromOptions(options) }),
      options: options as any,
      runtime: {} as any,
      packageJson: {},
      report: vi.fn(),
    },
    { ...input, ...overrides }
  );
  if (result.kind !== 'continue') throw new Error(`Unexpected ${result.kind}`);
  const { matchesBranch, ...git } = result.output.git;
  return { ...result.output, git };
};

const { beforeSend } = Sentry.getClient()?.getOptions() ?? {};

/**
 * How a failed git call reaches the user and Sentry: the error it throws, and whether Sentry drops
 * the event or the fingerprint it groups it under.
 *
 * @param call The git call to run.
 * @param names Strings to replace by stable names, such as the repository's path.
 *
 * @returns The error and what Sentry does with it.
 */
async function failureOf(call: () => Promise<unknown>, names: Record<string, string> = {}) {
  const error = await call().then(
    () => expect.fail('Expected the git call to reject'),
    (error_) => error_
  );
  const event = beforeSend?.({ exception: { values: [] } } as any, {
    originalException: error,
  }) as Sentry.ErrorEvent | null;
  return normalize(
    {
      name: error.name,
      message: stripAnsi(error.message),
      sentry: event ? { fingerprint: event.fingerprint ?? 'default' } : 'dropped',
    },
    names
  );
}

/** Puts a git that never answers first on `PATH`, so a timeout fires on every machine and git version. */
function useSilentGit() {
  const bin = createDirectory();
  writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nexec sleep 30\n');
  chmodSync(path.join(bin, 'git'), 0o755);
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
}

describe('getGitInfo', () => {
  it('describes a detached checkout with uncommitted changes', async () => {
    const { repository, base, feature } = featureBranch();
    repository.git('checkout', '-q', '--detach');
    // One staged, one unstaged and one untracked change, so each listing counts toward the hash.
    repository.write({ 'package.json': '{"name":"my-app","private":true}\n' });
    repository.git('add', 'package.json');
    repository.write({ 'src/Button.tsx': 'export const Button = 3;\n', 'src/New.tsx': 'new\n' });

    const info = await getGitInfo({ log: new TestLogger() });

    expect(normalize(info, names(repository, { base, feature }))).toMatchInlineSnapshot(`
      {
        "branch": "HEAD",
        "cloneDepth": "full",
        "cloneFilter": "full",
        "commit": "<feature>",
        "committedAt": 1767226140000,
        "committerEmail": "pin@example.com",
        "committerName": "Pin Tester",
        "repositoryRootDir": "<repo>",
        "slug": "acme/widgets",
        "uncommittedHash": "dca260df20d71a28dabf0aae4441798ad74d711b",
        "userEmail": "pin@example.com",
        "userEmailHash": "903a79bf5a4191f11b25775c48030745",
      }
    `);
  });
});

describe('the gitInfo task', () => {
  it('finds the baseline and the files changed since it', async () => {
    const { repository, base, feature } = featureBranch();
    const index = fakeIndex([
      { number: 1, commit: base, branch: 'main', committedAt: repository.committedAt(base) },
    ]);
    // The CLI's own output, at a configured path, doesn't count as an uncommitted change.
    repository.write({ 'custom-output.log': 'log\n' });

    const output = await gather(index.client, {}, { logFile: 'custom-output.log' });

    expect(normalize(output, names(repository, { base, feature }))).toMatchInlineSnapshot(`
      {
        "branchDecisions": {
          "autoAcceptChanges": false,
          "exitOnceUploaded": false,
          "exitZeroOnChanges": false,
          "forceRebuild": false,
          "ignoreLastBuildOnBranch": false,
          "onlyChanged": true,
          "skip": false,
        },
        "build": {
          "branch": "main",
          "changeCount": 0,
          "commit": "<base>",
          "committedAt": 1767225900000,
          "id": "build-1",
          "isLocalBuild": false,
          "number": 1,
          "status": "PASSED",
          "uncommittedHash": "",
        },
        "git": {
          "baselineCommits": [
            "<base>",
          ],
          "branch": "feature",
          "changedFiles": [
            "src/Button.tsx",
          ],
          "cloneDepth": "full",
          "cloneFilter": "full",
          "commit": "<feature>",
          "committedAt": 1767226140000,
          "committerEmail": "pin@example.com",
          "committerName": "Pin Tester",
          "fromCI": false,
          "gitUserEmail": "pin@example.com",
          "packageMetadataChanges": [],
          "parentCommits": [
            "<base>",
          ],
          "replacementBuildIds": [],
          "rootPath": "<repo>",
          "slug": "acme/widgets",
          "uncommittedHash": "",
          "version": "<git version>",
          "visitedCommits": [
            {
              "commit": "<feature>",
              "hasBuild": false,
              "isMergePoint": false,
              "isProbableSquashMerge": false,
              "isShallowBoundary": false,
              "parentCommits": [
                "<base>",
              ],
            },
            {
              "commit": "<base>",
              "hasBuild": true,
              "isMergePoint": false,
              "isProbableSquashMerge": false,
              "isShallowBoundary": false,
              "parentCommits": [],
            },
          ],
        },
        "isOnboarding": false,
        "projectMetadata": {
          "creationDate": "2026-01-01T00:05:00.000Z",
          "hasRouter": false,
          "numberOfAppFiles": 0,
          "numberOfCommitters": 0,
        },
        "setForceRebuild": false,
        "turboSnap": {},
      }
    `);
    expect(index.queries).toMatchInlineSnapshot(`
      [
        "FirstCommittedAtQuery",
        "HasBuildsWithCommitsQuery",
        "MergeCommitsQuery",
        "LastBuildQuery",
        "BaselineCommitsQuery",
      ]
    `);
  });

  it('fails outside a repository', async () => {
    process.chdir(createDirectory());

    expect(await failureOf(() => gather(fakeIndex([]).client))).toMatchInlineSnapshot(`
      {
        "message": "✖ Unable to execute command: git rev-parse --git-dir
      Chromatic only works from inside a Git repository.

      You can initialize a new Git repository with \`git init\`.

      You will also need a single commit in order to run a build. To do that:

      - Add a file (or multiple files) with \`git add <FILE_PATH(S)>\`
      - Commit the file(s) with \`git commit --message="<MESSAGE>"\`

      Once you've done so, please run this build again.

      For more information on Git, feel free to check out the Pro Git book: https://git-scm.com/book/en/v2",
        "name": "GitError",
        "sentry": {
          "fingerprint": [
            "git-not-a-repository",
            "git rev-parse",
          ],
        },
      }
    `);
  });

  it('fails when git runs out of time', async () => {
    const repository = createRepository();
    repository.commit('first', { 'a.txt': 'a\n' });
    process.chdir(repository.root);
    useSilentGit();

    expect(await failureOf(() => gather(fakeIndex([]).client, {}, { gitTimeout: 200 })))
      .toMatchInlineSnapshot(`
        {
          "message": "Git command timed out after 200ms: git rev-parse --git-dir
        To give git more time, set \`gitTimeout\` (in seconds) in your Chromatic config file.",
          "name": "GitError",
          "sentry": {
            "fingerprint": [
              "git-timeout",
              "git rev-parse",
            ],
          },
        }
      `);
  });
});
