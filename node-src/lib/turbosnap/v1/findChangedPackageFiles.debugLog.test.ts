import { expect, it } from 'vitest';

import { GitTimeout, openRepository } from '../../../git';
import TestLogger from '../../testLogger';
import { findChangedPackageFiles } from './findChangedPackageFiles';

it('logs each git show command, but not the file it reads', async () => {
  const log = new TestLogger();

  // Compares this repository's own package.json at HEAD with itself as a baseline (`HEAD~0`),
  // through real git, so it needs no history and works in a shallow clone.
  const changed = await findChangedPackageFiles(
    { repository: openRepository({ log, timeout: GitTimeout.default() }) },
    [{ commit: 'HEAD~0', changedFiles: ['package.json'] }]
  );

  // A failed read would count the file as changed.
  expect(changed).toStrictEqual([]);
  const debug = log.debug.mock.calls.map(([message]) => String(message));
  expect(debug).toEqual(
    expect.arrayContaining([
      expect.stringMatching(/^execGitCommand: git show '?HEAD~0:package\.json'?$/),
      'execGitCommand: git show HEAD:package.json',
    ])
  );
  expect(debug.filter((message) => message.startsWith('execGitCommand result'))).toStrictEqual([]);
});
