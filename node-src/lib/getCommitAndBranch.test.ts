import envCi from 'env-ci';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GitTimeout, openRepository } from '../git';
import * as checkout from '../git/checkout';
import * as history from '../git/history';
import gitOneCommit from '../ui/messages/errors/gitOneCommit';
import customGitHubAction from '../ui/messages/info/customGitHubAction';
import noCommitDetails from '../ui/messages/warnings/noCommitDetails';
import travisInternalBuild from '../ui/messages/warnings/travisInternalBuild';
import getCommitAndBranch from './getCommitAndBranch';
import TestLogger from './testLogger';

vi.mock('env-ci');
// The getters getCommitAndBranch calls, so their answers come from the mocks.
vi.mock('../git/checkout');
vi.mock('../git/history');

const getBranch = vi.mocked(checkout.getBranch);
const getCommit = vi.mocked(history.getCommit);
const hasPreviousCommit = vi.mocked(checkout.hasPreviousCommit);

const log = new TestLogger();
const repository = openRepository({ log, timeout: GitTimeout.default() });

const getInfo = (options?: Parameters<typeof getCommitAndBranch>[1]) =>
  getCommitAndBranch({ log, repository }, options);

beforeEach(() => {
  // clear out the CI environment variables we use
  // so we can customize what is present per test
  for (const environment of [
    'CHROMATIC_BRANCH',
    'CHROMATIC_PULL_REQUEST_SHA',
    'CHROMATIC_SHA',
    'CHROMATIC_SLUG',
    'CI_BRANCH',
    'CI',
    'GERRIT_BRANCH',
    'GITHUB_ACTIONS',
    'GITHUB_BASE_REF',
    'GITHUB_EVENT_NAME',
    'GITHUB_HEAD_REF',
    'GITHUB_REF',
    'GITHUB_REPOSITORY',
    'GITHUB_SHA',
    'HEAD',
    'REPOSITORY_URL',
    'TRAVIS_COMMIT',
    'TRAVIS_EVENT_TYPE',
    'TRAVIS_PULL_REQUEST_BRANCH',
    'TRAVIS_PULL_REQUEST_SHA',
    'TRAVIS_PULL_REQUEST_SLUG',
    'TRAVIS_REPO_SLUG',
  ]) {
    vi.stubEnv(environment, '');
  }
  envCi.mockReturnValue({});
  getBranch.mockResolvedValue('main');
  getCommit.mockResolvedValue({
    commit: '48e0c83fadbf504c191bc868040b7a969a4f1feb',
    committedAt: 1_640_094_096_000,
    committerName: 'GitHub',
    committerEmail: 'noreply@github.com',
  });
  hasPreviousCommit.mockResolvedValue(true);
});

afterEach(() => {
  vi.unstubAllEnvs();
  envCi.mockReset();
  getBranch.mockReset();
  getCommit.mockReset();
});

const commitInfo = {
  committedAt: 1_640_131_292,
  committerName: 'Gert Hengeveld',
  committerEmail: 'gert@chromatic.com',
};

describe('getCommitAndBranch', () => {
  it('fails with the commit lookup when both it and the branch lookup fail', async () => {
    getCommit.mockRejectedValue(new Error('git log failed'));
    getBranch.mockRejectedValue(new Error('git branch failed'));

    await expect(getInfo()).rejects.toThrow('git log failed');
  });

  it('returns commit and branch info', async () => {
    vi.stubEnv('GITHUB_EVENT_NAME', 'push');

    const info = await getInfo();
    expect(info).toMatchObject({
      branch: 'main',
      commit: '48e0c83fadbf504c191bc868040b7a969a4f1feb',
      committedAt: 1_640_094_096_000,
      committerName: 'GitHub',
      committerEmail: 'noreply@github.com',
      slug: undefined,
    });
  });

  it('recovers from errors inside env-ci', async () => {
    envCi.mockImplementation(() => {
      throw new Error('oh no');
    });

    getBranch.mockResolvedValue('HEAD');
    getCommit.mockImplementation((_, commit) =>
      Promise.resolve({ commit: commit as string, ...commitInfo })
    );
    const info = await getInfo();
    expect(info).toMatchObject({
      branch: 'HEAD',
      fromCI: false,
    });
  });

  it('retrieves CI context', async () => {
    vi.stubEnv('GITHUB_EVENT_NAME', 'push');

    envCi.mockReturnValue({
      isCi: true,
      service: 'ci-service',
      branch: 'ci-branch',
      commit: 'ci-commit',
      slug: 'chromaui/env-ci',
    });
    getBranch.mockResolvedValue('HEAD');
    getCommit.mockImplementation((_, commit) =>
      Promise.resolve({ commit: commit as string, ...commitInfo })
    );
    const info = await getInfo();
    expect(info).toMatchObject({
      branch: 'ci-branch',
      commit: 'ci-commit',
      slug: 'chromaui/env-ci',
      fromCI: true,
      ciService: 'ci-service',
    });
  });

  it('prefers prBranch over ciBranch', async () => {
    vi.stubEnv('GITHUB_EVENT_NAME', 'push');

    envCi.mockReturnValue({
      branch: 'ci-branch',
      prBranch: 'ci-pr-branch',
    });
    getBranch.mockResolvedValue('HEAD');
    const info = await getInfo();
    expect(info).toMatchObject({ branch: 'ci-pr-branch' });
  });

  it('removes origin/ prefix in branch name', async () => {
    vi.stubEnv('GITHUB_EVENT_NAME', 'push');

    getBranch.mockResolvedValue('origin/main');
    const info = await getInfo();
    expect(info).toMatchObject({ branch: 'main' });
  });

  it('throws when there is only one commit, CI', async () => {
    hasPreviousCommit.mockResolvedValue(false);
    await expect(getInfo({ ci: true })).rejects.toThrow('Found only one commit');
  });

  it('does NOT throw when there is only one commit, non-CI', async () => {
    envCi.mockReturnValue({ isCi: false });
    hasPreviousCommit.mockResolvedValue(false);
    const info = await getInfo();
    expect(info).toMatchObject({});
  });

  describe('with branchName', () => {
    it('uses provided branchName as branch', async () => {
      vi.stubEnv('GITHUB_EVENT_NAME', 'push');

      const info = await getInfo({ branchName: 'foobar' });
      expect(info).toMatchObject({ branch: 'foobar' });
    });

    it('does not remove origin/ prefix in branch name', async () => {
      vi.stubEnv('GITHUB_EVENT_NAME', 'push');

      const info = await getInfo({ branchName: 'origin/foobar' });
      expect(info).toMatchObject({ branch: 'origin/foobar' });
    });
  });

  describe('with patchBaseRef', () => {
    it('uses provided patchBaseRef as branch', async () => {
      vi.stubEnv('GITHUB_EVENT_NAME', 'push');

      const info = await getInfo({ patchBaseRef: 'foobar' });
      expect(info).toMatchObject({ branch: 'foobar' });
    });

    it('prefers branchName over patchBaseRef', async () => {
      vi.stubEnv('GITHUB_EVENT_NAME', 'push');

      const info = await getInfo({ branchName: 'foo', patchBaseRef: 'bar' });
      expect(info).toMatchObject({ branch: 'foo' });
    });
  });

  describe('with chromatic env vars', () => {
    it('sets the expected info', async () => {
      vi.stubEnv('CHROMATIC_SHA', 'f78db92d');
      vi.stubEnv('CHROMATIC_BRANCH', 'feature');
      vi.stubEnv('CHROMATIC_SLUG', 'chromaui/chromatic');
      getCommit.mockImplementation((_, commit) =>
        Promise.resolve({ commit: commit as string, ...commitInfo })
      );
      const info = await getInfo();
      expect(info).toMatchObject({
        branch: 'feature',
        commit: 'f78db92d',
        ...commitInfo,
        slug: 'chromaui/chromatic',
      });
    });

    it('falls back to the provided SHA when commit cannot be retrieved', async () => {
      vi.stubEnv('CHROMATIC_SHA', 'f78db92d');
      vi.stubEnv('CHROMATIC_BRANCH', 'feature');
      getCommit
        .mockResolvedValueOnce({
          commit: '48e0c83fadbf504c191bc868040b7a969a4f1feb',
          ...commitInfo,
        })
        .mockRejectedValueOnce(
          new Error('fatal: bad object 48e0c83fadbf504c191bc868040b7a969a4f1feb')
        );
      const info = await getInfo();
      expect(info).toMatchObject({ branch: 'feature', commit: 'f78db92d' });
      expect(log.warn).toHaveBeenCalledWith(expect.stringMatching('Commit f78db92 does not exist'));
    });

    it('does not remove origin/ prefix in branch name', async () => {
      vi.stubEnv('CHROMATIC_SHA', 'f78db92d');
      vi.stubEnv('CHROMATIC_BRANCH', 'origin/feature');
      const info = await getInfo();
      expect(info).toMatchObject({ branch: 'origin/feature' });
    });
  });

  describe('GitHub PR build', () => {
    it('sets the expected info', async () => {
      vi.stubEnv('GITHUB_EVENT_NAME', 'pull_request');
      vi.stubEnv('GITHUB_HEAD_REF', 'github');
      vi.stubEnv('GITHUB_REPOSITORY', 'chromaui/github');
      vi.stubEnv('GITHUB_SHA', '3276c796');
      getCommit.mockResolvedValue({ commit: 'c11da9a9', ...commitInfo });
      const info = await getInfo();
      expect(getCommit).toHaveBeenLastCalledWith(repository, 'github');
      expect(getCommit.mock.lastCall?.[0]).toBe(repository);
      expect(info).toMatchObject({
        branch: 'github',
        commit: 'c11da9a9',
        ...commitInfo,
        slug: 'chromaui/github',
      });
    });

    it('throws on missing variable', async () => {
      vi.stubEnv('GITHUB_EVENT_NAME', 'pull_request');
      vi.stubEnv('GITHUB_HEAD_REF', 'github');
      vi.stubEnv('GITHUB_SHA', '');
      await expect(getInfo()).rejects.toThrow('Missing GitHub environment variable');
      vi.stubEnv('GITHUB_HEAD_REF', '');
      vi.stubEnv('GITHUB_SHA', '3276c796');
      await expect(getInfo()).rejects.toThrow('Missing GitHub environment variable');
    });

    it('throws on cross-fork PR (where refs are equal)', async () => {
      vi.stubEnv('GITHUB_EVENT_NAME', 'pull_request');
      vi.stubEnv('GITHUB_BASE_REF', 'github');
      vi.stubEnv('GITHUB_HEAD_REF', 'github');
      vi.stubEnv('GITHUB_SHA', '3276c796');
      await expect(getInfo()).rejects.toThrow('Cross-fork PR builds unsupported');
    });
  });

  describe('Travis PR build', () => {
    it('sets the expected info', async () => {
      vi.stubEnv('TRAVIS_EVENT_TYPE', 'pull_request');
      vi.stubEnv('TRAVIS_PULL_REQUEST_SHA', 'ef765ac7');
      vi.stubEnv('TRAVIS_PULL_REQUEST_BRANCH', 'travis');
      vi.stubEnv('TRAVIS_PULL_REQUEST_SLUG', 'chromaui/travis');
      getCommit.mockImplementation((_, commit) =>
        Promise.resolve({ commit: commit as string, ...commitInfo })
      );
      const info = await getInfo();
      expect(info).toMatchObject({
        branch: 'travis',
        commit: 'ef765ac7',
        ...commitInfo,
        slug: 'chromaui/travis',
      });
    });

    it('throws on missing variable', async () => {
      vi.stubEnv('TRAVIS_EVENT_TYPE', 'pull_request');
      vi.stubEnv('TRAVIS_PULL_REQUEST_SHA', 'ef765ac7');
      await expect(getInfo()).rejects.toThrow('Missing Travis environment variable');
    });
  });

  describe('with mergeQueue branch', () => {
    it('passes the merge queue branch name through unchanged', async () => {
      const mergeQueueBranch =
        'gh-readonly-queue/main/pr-4-48e0c83fadbf504c191bc868040b7a969a4f1feb';
      const info = await getInfo({ branchName: mergeQueueBranch });
      expect(info).toMatchObject({ branch: mergeQueueBranch });
    });
  });
});

// Every log call, in order, as [level, ...arguments].
const recordedRun = async (options?: Parameters<typeof getCommitAndBranch>[1]) => {
  const recorder = new TestLogger();
  const lines: unknown[][] = [];
  for (const level of ['debug', 'info', 'warn', 'error'] as const) {
    recorder[level].mockImplementation((...arguments_) => lines.push([level, ...arguments_]));
  }
  const result = await getCommitAndBranch({ log: recorder, repository }, options);
  return { result, lines };
};
const gitInfoLine = (info: Record<string, unknown>) => [
  'debug',
  `git info: ${JSON.stringify(info)}`,
];

// What each source of commit and branch returns and logs, in order, when git can't read the commit
// it names. The commit then falls back to the SHA from the environment, dated now.
describe('getCommitAndBranch fallbacks', () => {
  const now = 1_700_000_000_000;
  const headCommit = { commit: '48e0c83fadbf504c191bc868040b7a969a4f1feb', ...commitInfo };
  const notFound = new Error('fatal: bad object');

  beforeEach(() => {
    vi.useFakeTimers({ now, toFake: ['Date'] });
    vi.stubEnv('CHROMATIC_ACTION', '');
    // git reads HEAD, and nothing else.
    getCommit.mockImplementation(async (_, reference) => {
      if (reference) throw notFound;
      return headCommit;
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('takes CHROMATIC_* over pull request variables, keeping its branch whole', async () => {
    for (const [name, value] of Object.entries({
      CHROMATIC_SHA: 'f78db92d',
      CHROMATIC_BRANCH: 'origin/feature',
      CHROMATIC_SLUG: 'org/app',
      CHROMATIC_PULL_REQUEST_SHA: 'aaaa1111',
      TRAVIS_EVENT_TYPE: 'pull_request',
      GITHUB_EVENT_NAME: 'pull_request',
    })) {
      vi.stubEnv(name, value);
    }
    envCi.mockReturnValue({ service: 'github', slug: 'ci/slug' });

    const { result, lines } = await recordedRun();

    const commit = { commit: 'f78db92d', committedAt: now, mergeCommit: 'aaaa1111' };
    const rest = { branch: 'origin/feature', slug: 'org/app', fromCI: true, ciService: 'github' };
    expect(result).toEqual({ ...commit, ...rest });
    expect(lines).toEqual([
      ['warn', noCommitDetails({ sha: 'f78db92d', env: 'CHROMATIC_SHA' })],
      ['debug', notFound],
      gitInfoLine({ commit, ...rest }),
    ]);
  });

  it('takes a Travis pull request over a GitHub one, warning about an internal build', async () => {
    for (const [name, value] of Object.entries({
      TRAVIS_EVENT_TYPE: 'pull_request',
      TRAVIS_PULL_REQUEST_SLUG: 'org/app',
      TRAVIS_REPO_SLUG: 'org/app',
      TRAVIS_PULL_REQUEST_SHA: 'ef765ac7',
      TRAVIS_PULL_REQUEST_BRANCH: 'origin/travis',
      TRAVIS_COMMIT: 'bbbb2222',
      GITHUB_EVENT_NAME: 'pull_request',
    })) {
      vi.stubEnv(name, value);
    }
    envCi.mockReturnValue({ service: 'travis' });

    const { result, lines } = await recordedRun();

    const commit = { commit: 'ef765ac7', committedAt: now, mergeCommit: 'bbbb2222' };
    const rest = { branch: 'travis', slug: 'org/app', fromCI: true, ciService: 'travis' };
    expect(result).toEqual({ ...commit, ...rest });
    expect(lines).toEqual([
      ['warn', travisInternalBuild()],
      ['warn', noCommitDetails({ sha: 'ef765ac7', env: 'TRAVIS_PULL_REQUEST_SHA' })],
      ['debug', notFound],
      ['warn', `Ignoring 'origin/' prefix in branch name.`],
      gitInfoLine({ commit, ...rest }),
    ]);
  });

  it('takes a GitHub pull request, falling back to GITHUB_SHA, as our Action', async () => {
    for (const [name, value] of Object.entries({
      GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_HEAD_REF: 'feature',
      GITHUB_BASE_REF: 'main',
      GITHUB_SHA: '3276c796',
      GITHUB_REPOSITORY: 'org/app',
      CHROMATIC_ACTION: 'true',
    })) {
      vi.stubEnv(name, value);
    }

    const { result, lines } = await recordedRun();

    const commit = { commit: '3276c796', committedAt: now, mergeCommit: '3276c796' };
    const rest = { branch: 'feature', slug: 'org/app', fromCI: true, ciService: 'chromaui/action' };
    expect(result).toEqual({ ...commit, ...rest });
    expect(lines).toEqual([
      ['info', customGitHubAction()],
      ['warn', noCommitDetails({ ref: 'feature', sha: '3276c796', env: 'GITHUB_HEAD_REF' })],
      ['debug', notFound],
      gitInfoLine({ commit, ...rest }),
    ]);
  });

  it("takes a detached HEAD's commit and branch from the CI, after warning about one commit", async () => {
    vi.stubEnv('GERRIT_BRANCH', 'origin/gerrit');
    vi.stubEnv('GITHUB_REF', 'refs/heads/other');
    vi.stubEnv('HEAD', 'HEAD');
    envCi.mockReturnValue({ commit: 'cccc3333', prBranch: 'HEAD', slug: 'ci/slug' });
    getBranch.mockResolvedValue('HEAD');
    hasPreviousCommit.mockResolvedValue(false);

    const { result, lines } = await recordedRun();

    const commit = { commit: 'cccc3333', committedAt: now };
    const rest = { branch: 'gerrit', slug: 'ci/slug', fromCI: false };
    expect(result).toEqual({ ...commit, ...rest, ciService: undefined });
    expect(lines).toEqual([
      ['warn', gitOneCommit(false)],
      ['warn', noCommitDetails({ sha: 'cccc3333' })],
      ['debug', notFound],
      ['warn', `Ignoring 'origin/' prefix in branch name.`],
      gitInfoLine({ commit, ...rest }),
    ]);
  });

  // Each source of a detached HEAD's branch wins over the ones after it.
  const branchSources = [
    ['prBranch', 'pr-branch'],
    ['ciBranch', 'ci-branch'],
    ['HEAD', 'netlify-branch'],
    ['GERRIT_BRANCH', 'gerrit-branch'],
    ['GITHUB_REF', 'github-ref'],
    ['CI_BRANCH', 'ci-branch-variable'],
  ];
  it.each([...branchSources, ['nothing', 'HEAD']])(
    "takes a detached HEAD's branch from %s",
    async (source, branch) => {
      const first = branchSources.findIndex(([name]) => name === source);
      const present = Object.fromEntries(first === -1 ? [] : branchSources.slice(first));
      for (const name of ['HEAD', 'GERRIT_BRANCH', 'GITHUB_REF', 'CI_BRANCH']) {
        vi.stubEnv(name, present[name] ?? '');
      }
      envCi.mockReturnValue({ prBranch: present.prBranch, branch: present.ciBranch });
      getBranch.mockResolvedValue('HEAD');

      const { result } = await recordedRun();

      expect(result.branch).toBe(branch);
    }
  );
});
