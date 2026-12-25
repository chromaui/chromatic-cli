import { beforeEach, Mock } from 'vitest';

import { GitTimeout, openRepository } from '../../../../git';
import TestLogger from '../../../testLogger';

export const ctx = {
  repository: openRepository({ log: new TestLogger(), timeout: GitTimeout.default() }),
};

// The suites of findChangedPackageFiles mock `readFileAt` from the git module and pass it here.
// This resets it before each test and returns `mockFileContents`, which makes each read return
// the file contents a test describes.
export function mockReadFileAt(readFileAt: Mock) {
  beforeEach(() => {
    readFileAt.mockReset();
  });

  return (packagesCommitsByFile) => {
    readFileAt.mockImplementation(async (_, revision, fileName) =>
      JSON.stringify(packagesCommitsByFile[fileName][revision])
    );
  };
}
