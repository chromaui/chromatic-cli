/**
 * Pins each failure a patch build's prepareWorkspace step throws for real, in real repositories,
 * and the Sentry captures when restoring the user's branch fails.
 */
import './environment';
import '../../errorMonitoring';

import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { git } from './__fixtures__/project';
import { type BuildRow, type Outcome, runBuild, throwing } from './run';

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

// npm installs the project with no network, so the restore after a failure runs offline, and runs
// its scripts even where a contributor's npm config turns them off.
const NPM = {
  npm_config_ignore_scripts: 'false',
  npm_config_offline: 'true',
  npm_config_audit: 'false',
  npm_config_fund: 'false',
  npm_config_update_notifier: 'false',
};

const packageJson = (scripts: Record<string, string> = {}) =>
  JSON.stringify({ name: 'my-app', scripts: { 'build-storybook': 'sb build', ...scripts } });

// Writes `blocker`, which the feature branch tracks, so checking out the feature branch fails.
const writeBlocker = `node --eval "require('fs').writeFileSync('blocker', 'x')"`;

/**
 * A repository on `feature`, one commit ahead of `main`, built as a patch build of the two.
 *
 * @param base The package.json on `main`, the merge base.
 *
 * @returns The row.
 */
function patchBuild(base = packageJson()): BuildRow {
  return {
    steps: ['prepareWorkspace'],
    packageJson: base,
    // The run writes its log file into the project, which must not count as a change.
    files: { '.gitignore': '*.log\n' },
    repository: true,
    argv: ['--patch-build', 'feature...main'],
    variables: NPM,
    prepare: (_, directory) => {
      git(directory, 'checkout', '-b', 'feature');
      writeFileSync(path.join(directory, 'package.json'), packageJson());
      writeFileSync(path.join(directory, 'blocker'), 'tracked');
      git(directory, 'add', '.');
      git(directory, 'commit', '--message', 'Feature');
    },
  };
}

const userFailure = (thrown: string, exitCode: number): Outcome => ({
  thrown,
  exitCode,
  sentry: [],
  print: 'task',
  onTaskError: true,
});

describe('failures a patch build throws before the build', () => {
  it('a workspace with uncommitted files', async () => {
    const row = patchBuild();
    const outcome = await runBuild({
      ...row,
      prepare: (ctx, directory) => {
        row.prepare?.(ctx, directory);
        writeFileSync(path.join(directory, 'untracked.txt'), '');
      },
    });
    expect(outcome).toEqual(userFailure('TaskFailure: Working directory is not clean', 101));
  });

  it('a branch ahead of its upstream', async () => {
    const remote = mkdtempSync(path.join(tmpdir(), 'failure-pin-remote-'));
    onTestFinished(() => rmSync(remote, { recursive: true, force: true }));
    const row = patchBuild();
    const outcome = await runBuild({
      ...row,
      prepare: (ctx, directory) => {
        row.prepare?.(ctx, directory);
        git(remote, 'init', '--bare');
        git(directory, 'remote', 'add', 'origin', remote);
        git(directory, 'push', '--set-upstream', 'origin', 'feature');
        git(directory, 'commit', '--allow-empty', '--message', 'Ahead');
      },
    });
    expect(outcome).toEqual(userFailure('TaskFailure: Workspace not up-to-date with remote', 102));
  });

  it('a base branch that does not exist', async () => {
    const outcome = await runBuild({ ...patchBuild(), argv: ['--patch-build', 'feature...nope'] });
    expect(outcome).toEqual(userFailure('TaskFailure: Could not find a merge base', 103));
  });

  it('an install that fails on the merge base exits 104, kept out of Sentry by its cause', async () => {
    const outcome = await runBuild(patchBuild(packageJson({ preinstall: 'exit 1' })));
    expect(outcome).toEqual({
      thrown: 'TaskFailure: Failed to install dependencies',
      exitCode: 104,
      sentry: [],
      print: 'box',
      onTaskError: true,
    });
  });
});

describe('captures when restoring the original branch fails', () => {
  it('prepareWorkspace reports a failed restore after a failed install, then fails with 104', async () => {
    const outcome = await runBuild(
      patchBuild(packageJson({ preinstall: `${writeBlocker} && exit 1` }))
    );
    expect(outcome).toEqual({
      thrown: 'TaskFailure: Failed to install dependencies',
      exitCode: 104,
      sentry: ['GitError [git-command-failed, git checkout, exit code 1]'],
      print: 'box',
      onTaskError: true,
    });
  });

  it("runBuild reports a failed restore and keeps the build's own failure", async () => {
    const row = patchBuild(packageJson({ preinstall: writeBlocker }));
    const outcome = await runBuild({
      ...row,
      steps: [...row.steps, throwing(() => new Error('Something broke'))],
    });
    expect(outcome).toEqual({
      thrown: 'Error: Something broke',
      exitCode: 255,
      sentry: ['Error', 'GitError [git-command-failed, git checkout, exit code 1]'],
      print: 'box',
      onTaskError: true,
    });
  });
});
