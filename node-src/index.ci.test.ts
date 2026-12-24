// Registers the mocks before `.` loads the modules they replace, so it stays the first import.
import './__fixtures__/runMocks';

import { describe, expect, it } from 'vitest';

import { runAll } from '.';
import { announcedBuild, getCommit, getContext } from './__fixtures__/runHarness';

describe('in CI', () => {
  it('detects standard CI environments', async () => {
    process.env = { CI: 'true', DISABLE_LOGGING: 'true' };
    const ctx = getContext(['--project-token=asdf1234']);
    await runAll(ctx);
    expect(ctx.exitCode).toBe(1);
    expect(announcedBuild).toMatchObject({
      fromCI: true,
    });
    expect(ctx.options.interactive).toBe(false);
  });

  it('detects CI passed as option', async () => {
    process.env = { DISABLE_LOGGING: 'true' };
    const ctx = getContext(['--project-token=asdf1234', '--ci']);
    await runAll(ctx);
    expect(ctx.exitCode).toBe(1);
    expect(announcedBuild).toMatchObject({
      fromCI: true,
    });
    expect(ctx.options.interactive).toBe(false);
  });

  it('detects Netlify CI', async () => {
    process.env = { REPOSITORY_URL: 'foo', DISABLE_LOGGING: 'true' };
    process.stdout.isTTY = false; // vitest 2.0+ adds this property

    const ctx = getContext(['--project-token=asdf1234']);
    await runAll(ctx);
    expect(ctx.exitCode).toBe(1);
    expect(announcedBuild).toMatchObject({
      fromCI: true,
    });
    expect(ctx.options.interactive).toBe(false);
  });

  it('detects Travis PR build, external', async () => {
    process.env = {
      CI: 'true',
      TRAVIS_EVENT_TYPE: 'pull_request',
      TRAVIS_PULL_REQUEST_SLUG: 'a',
      TRAVIS_REPO_SLUG: 'b',
      TRAVIS_PULL_REQUEST_SHA: 'travis-commit',
      TRAVIS_PULL_REQUEST_BRANCH: 'travis-branch',
      DISABLE_LOGGING: 'true',
    };
    getCommit.mockReturnValue(
      Promise.resolve({
        commit: 'travis-commit',
        committedAt: 1234,
        committerEmail: 'test@test.com',
        committerName: 'tester',
      })
    );
    const ctx = getContext(['--project-token=asdf1234']);
    await runAll(ctx);
    expect(ctx.exitCode).toBe(1);
    expect(announcedBuild).toMatchObject({
      commit: 'travis-commit',
      branch: 'travis-branch',
      fromCI: true,
    });
    expect(ctx.options.interactive).toBe(false);
    expect(ctx.testLogger.warnings.length).toBe(0);
  });

  it('detects Travis PR build, internal', async () => {
    process.env = {
      CI: 'true',
      TRAVIS_EVENT_TYPE: 'pull_request',
      TRAVIS_PULL_REQUEST_SLUG: 'a',
      TRAVIS_REPO_SLUG: 'a',
      TRAVIS_PULL_REQUEST_SHA: 'travis-commit',
      TRAVIS_PULL_REQUEST_BRANCH: 'travis-branch',
      DISABLE_LOGGING: 'true',
    };
    getCommit.mockReturnValue(
      Promise.resolve({
        commit: 'travis-commit',
        committedAt: 1234,
        committerEmail: 'test@test.com',
        committerName: 'tester',
      })
    );
    const ctx = getContext(['--project-token=asdf1234']);
    await runAll(ctx);
    expect(ctx.exitCode).toBe(1);
    expect(announcedBuild).toMatchObject({
      commit: 'travis-commit',
      branch: 'travis-branch',
      fromCI: true,
    });
    expect(ctx.options.interactive).toBe(false);
    expect(ctx.testLogger.warnings.length).toBe(1);
    expect(ctx.testLogger.warnings[0]).toMatch(
      /Running on a Travis PR build from an internal branch/
    );
  });
});
