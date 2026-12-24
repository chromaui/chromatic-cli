import { beforeEach, vi } from 'vitest';

import { GitTimeout, openRepository } from '../../../git';
import TestLogger from '../../testLogger';
import { readStatsFile } from '../stats/readStatsFile';
import { traceChangedFiles as traceChangedFilesV1 } from '../v1';
import { traceChangedFiles as traceChangedFilesV2 } from '../v2';
import { realProjectFiles } from '../v2/projectFiles';

// The suites of `traceChangedFiles` in ../index.ts. Each test file mocks `../stats/readStatsFile`,
// `../v1`, `../v2` and `../v2/projectFiles` with `vi.mock`, which Vitest hoists only within the file
// that declares it, and importing this module sets those mocks' defaults before each test.

export const projectFiles = { kind: 'real-project-files', isFile: () => false };

export const stats = { modules: [] };
export const v1Result = {
  status: 'traced' as const,
  onlyStoryFiles: { button: ['./src/Button.stories.tsx'] },
  turboSnap: {},
  untracedFiles: [],
};

export function makeInput() {
  const log = new TestLogger();
  return {
    log,
    repository: openRepository({ log, timeout: GitTimeout.default() }),
    turboSnap: {},
    options: { untraced: ['**/*.md'] },
    env: {},
    git: { changedFiles: ['./src/Button.tsx'], rootPath: '/repo' },
    statsPath: '/repo/packages/ui/storybook-static/preview-stats.json',
    client: { runQuery: vi.fn() },
    buildId: 'head-build',
    sourceDir: '/repo/packages/ui/storybook-static',
    storybook: {
      projectRoot: '/repo/packages/ui',
      configDir: '/repo/packages/ui/.storybook',
      staticDirs: ['/repo/packages/ui/public'],
    },
  } as any;
}

beforeEach(() => {
  vi.mocked(realProjectFiles).mockReturnValue(projectFiles as any);
  vi.mocked(readStatsFile).mockResolvedValue(stats);
  vi.mocked(traceChangedFilesV2).mockResolvedValue({ status: 'fallback' });
  vi.mocked(traceChangedFilesV1).mockResolvedValue(v1Result);
});
