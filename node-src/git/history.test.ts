import { chmodSync, writeFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

import TestLogger from '../lib/testLogger';
import {
  findMergeBase,
  getChangedFilesSince,
  GitTimeout,
  listCommits,
  openRepository,
  Reference,
  type Repository,
  Sha,
} from '.';
import { createDirectory } from './pin/repository';

const sha = 'c0ffee' as Sha;
const head = Reference.from('HEAD');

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
