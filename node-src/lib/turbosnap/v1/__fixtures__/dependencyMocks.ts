import snykGraph from '@snyk/dep-graph';
import {
  copyFileSync as unMockedCopyFileSync,
  mkdtempSync as unMockedMkdtempSync,
  readFileSync as unMockedReadFileSync,
  statSync as unMockedStatSync,
} from 'fs';
import { getPnpmLockfileParser, parsePnpmWorkspaceProject } from 'snyk-nodejs-lockfile-parser';
import snyk from 'snyk-nodejs-plugin';
import { afterEach, beforeEach, Mock, vi } from 'vitest';

import * as git from '../../../../git';
import { GitTimeout, openRepository } from '../../../../git';
import { Context } from '../../../../types';
import getEnvironment from '../../../getEnvironment';
import { isFile as unMockedIsFile } from '../../../pathKind';
import TestLogger from '../../../testLogger';

// The suites of findChangedDependencies mock the lockfile parsers, `fs`, `pathKind` and the git
// functions below with `vi.mock`, which Vitest hoists only within the test file that declares it.
// Importing this module gives those mocks their defaults and resets them after each test.

export const tmpdir = '/tmpdir';

const statSync = unMockedStatSync as Mock;
statSync.mockReturnValue({ size: 1 });

export const copyFileSync = unMockedCopyFileSync as Mock;
copyFileSync.mockReturnValue(undefined);

const mkdtempSync = unMockedMkdtempSync as Mock;
mkdtempSync.mockReturnValue(tmpdir);

export const isFile = unMockedIsFile as Mock;

export const readFileSync = unMockedReadFileSync as Mock;
readFileSync.mockReturnValue('');

export const getRepositoryRoot = vi.mocked(git.getRepositoryRoot);
export const copyFileAt = vi.mocked(git.copyFileAt);
const findFilesFromRepositoryRoot = vi.mocked(git.findFilesFromRepositoryRoot);
export const pathExistsAt = vi.mocked(git.pathExistsAt);
export const pnpmLockfileParser = vi.mocked(getPnpmLockfileParser);
export const pnpmWorkspaceProject = vi.mocked(parsePnpmWorkspaceProject);
export const inspect = vi.mocked(snyk.inspect);
export const createChangedPackagesGraph = vi.mocked(snykGraph.createChangedPackagesGraph);

// Emulates `git ls-files` over the given tracked files: a `**/` pattern matches the name in any
// subdirectory (but not the root), other patterns match exactly, and results come back sorted the
// way the git index is.
export function mockTrackedFiles(files: string[]) {
  findFilesFromRepositoryRoot.mockImplementation((_, __, ...patterns) =>
    Promise.resolve(
      files
        .toSorted()
        .filter((file) =>
          patterns.some((pattern) =>
            pattern.startsWith('**/') ? file.endsWith(pattern.slice(2)) : file === pattern
          )
        )
    )
  );
}

beforeEach(() => {
  getRepositoryRoot.mockResolvedValue('/root');
  mockTrackedFiles(['package.json', 'yarn.lock']);
  copyFileAt.mockResolvedValue();
  pathExistsAt.mockResolvedValue(false);
});
afterEach(() => {
  getRepositoryRoot.mockReset();
  copyFileAt.mockReset();
  findFilesFromRepositoryRoot.mockReset();
  pnpmLockfileParser.mockReset();
  pnpmWorkspaceProject.mockReset();
  inspect.mockReset();
  createChangedPackagesGraph.mockReset();
});

export const getContext = (
  input: Partial<Omit<Context, 'git' | 'options'>> & {
    git: Partial<Context['git']>;
    options?: Partial<Context['options']>;
  }
) =>
  ({
    log: new TestLogger(),
    options: {},
    env: getEnvironment(),
    repository: openRepository({ log: new TestLogger(), timeout: GitTimeout.default() }),
    // A Storybook at the repository root that getRepositoryRoot's mock returns.
    storybook: { projectRoot: '/root' },
    ...input,
  }) as Context;

// Stats that load no workspace, so every change counts, as it did before scoping.
export const noStats = { modules: [] };

export const AMetadataChanges = [{ changedFiles: ['package.json'], commit: 'A' }];

type builDepGraphInput = string | { name: string; dependencies: builDepGraphInput[] };

function buildDepGraph(depSpec: builDepGraphInput[]) {
  return depSpec.map((dep) => {
    if (typeof dep === 'string') {
      const [name, version] = dep.split('@');
      return { name, version, dependencies: {} };
    } else {
      const [name, version] = dep.name.split('@');
      return {
        name,
        version,
        dependencies: Object.fromEntries(buildDepGraph(dep.dependencies).map((d) => [d.name, d])),
      };
    }
  });
}

export function mockInspect(...inspectCalls: builDepGraphInput[][]) {
  for (const dependencies of inspectCalls) {
    inspect.mockResolvedValueOnce({
      scannedProjects: [
        {
          depGraph: {
            getDepPkgs: () => buildDepGraph(dependencies),
          },
        },
      ],
    } as any);
  }
}

export function mockChangedPackagesGraph(dependencies: string[]) {
  createChangedPackagesGraph.mockResolvedValue({
    getDepPkgs: () =>
      dependencies.map((dep: string) => {
        const [name, version] = dep.split('@');
        return { name, version };
      }),
  } as any);
}
