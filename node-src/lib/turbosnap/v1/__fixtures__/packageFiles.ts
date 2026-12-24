import { beforeEach, Mock } from 'vitest';

import { GitTimeout, openRepository } from '../../../../git';
import TestLogger from '../../../testLogger';

export const log = new TestLogger();
export const ctx = { repository: openRepository({ log, timeout: GitTimeout.default() }) };

// The suites of findChangedPackageFiles mock `../../../git/runner`, which only test files may import,
// and pass its `runGit` here. This resets it before each test and returns `mockFileContents`, which
// makes each `git show` return the file contents a test describes.
export function mockGitShow(runGit: Mock) {
  beforeEach(() => {
    runGit.mockReset();
  });

  return (packagesCommitsByFile) => {
    runGit.mockImplementation(async (_, input) => {
      const regexResults = /show\s([^:]*):(.*)/g.exec(input.join(' '));
      if (!regexResults) return '';

      const commit = regexResults[1];
      const fileName = regexResults[2];

      const packageObject = packagesCommitsByFile[fileName][commit];

      return JSON.stringify(packageObject);
    });
  };
}
