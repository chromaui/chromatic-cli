import { vi } from 'vitest';

import GraphQLClient from '../../../../io/graphqlClient';
import { Stats } from '../../../../types';
import TestLogger from '../../../testLogger';
import { traceChangedFiles } from '../index';
import { ProjectFiles } from '../projectFiles';
import { InMemoryDisk, inMemoryProjectFiles } from '../projectFiles.fake';

// The suites of `traceChangedFiles` in ../index.ts run it for real against an in-memory disk, with a
// fake GraphQL client as its only network.

export type FailureLogLevel = Parameters<typeof traceChangedFiles>[0]['failureLogLevel'];

export const projectRoot = '/repo/packages/ui';
export const configDirectory = `${projectRoot}/.storybook`;

export const STORY = './src/Button.stories.tsx';
export const PREVIEW = './.storybook/preview.ts';
const DEPENDENCY = './node_modules/react/index.js';
export const STORIES_ENTRY = './storybook-stories.js';
export const CONFIG_ENTRY = './storybook-config-entry.js';

// The names a builder generates have no file on disk; everything else the stats mention does, which
// is what keeps a test from having to list every source file its stats name.
const SYNTHETIC = ['storybook-stories.js', 'storybook-config-entry.js', '|lazy|'];

const manifestPath = '/repo/packages/ui/storybook-static/.chromatic/turbosnap-manifest.json';

export function setup() {
  const disk: InMemoryDisk = {
    directories: {
      [configDirectory]: ['main.ts', 'preview.ts', 'static'],
      [`${configDirectory}/static`]: ['logo.svg'],
    },
    packageVersions: { storybook: '9.1.20' },
    isAbsent: (candidate) => SYNTHETIC.some((name) => candidate.includes(name)),
  };
  const runQuery = vi.fn().mockResolvedValue({
    buildUploadHashes: { build: { turboSnapStatus: 'APPLIED', turboSnapMechanism: 'HASH_BASED' } },
  });
  return { disk, log: new TestLogger(), projectFiles: inMemoryProjectFiles(disk), runQuery };
}

type Fixture = ReturnType<typeof setup>;

// Runs the entry point against the fixture's disk, with the fake client as its only network. A
// `patchFiles` override replaces adapter methods for the paths only a failing read or write reaches.
export function trace(
  { log, projectFiles, runQuery }: Fixture,
  patchFiles: Partial<ProjectFiles> = {},
  failureLogLevel: FailureLogLevel = 'error',
  overrides: {
    gitRoot?: string;
    externals?: string[];
    onlyChanged?: boolean;
    stats?: Stats;
    e2ePackage?: string;
  } = {}
) {
  return traceChangedFiles({
    log,
    failureLogLevel,
    onlyChanged: true,
    graphqlClient: { runQuery } as unknown as GraphQLClient,
    buildId: 'build-id',
    stats: stats(),
    manifestPath,
    projectRoot,
    gitRoot: '/repo',
    untraced: [],
    configDir: configDirectory,
    staticDirs: [`${configDirectory}/static`],
    externals: [],
    projectFiles: { ...projectFiles, ...patchFiles },
    ...overrides,
  });
}

// A stats file describing a healthy graph: a story imported by the stories entry, the preview
// imported by the config entry, and the one `node_modules` file that makes a dependency visible.
function stats(): Stats {
  return {
    modules: [
      { id: 1, name: STORY, reasons: [{ moduleName: STORIES_ENTRY }] },
      { id: 2, name: PREVIEW, reasons: [{ moduleName: CONFIG_ENTRY }] },
      { id: 3, name: DEPENDENCY, reasons: [{ moduleName: STORY }] },
    ],
  };
}

// The mutation input the Index received, or undefined when nothing was uploaded.
export function uploaded({ runQuery }: Fixture) {
  return runQuery.mock.calls[0]?.[1]?.input;
}

// The diagnostic manifest as written, or undefined when none was written.
export function writtenManifest({ disk }: Fixture) {
  const contents = disk.writtenFiles?.[manifestPath];
  return contents === undefined ? undefined : JSON.parse(contents);
}
