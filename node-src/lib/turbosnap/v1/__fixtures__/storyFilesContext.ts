import path from 'path';
import { afterEach } from 'vitest';

import { Context } from '../../../../types';
import TestLogger from '../../../testLogger';

// The suites of getDependentStoryFiles in ../getDependentStoryFiles.ts. Importing this module resets
// the shared logger's mocks after each test.

export const CSF_GLOB = String.raw`./src sync ^\.\/(?:(?!\.)(?=.)[^/]*?\.stories\.js)$`;
export const statsPath = 'preview-stats.json';
// Builds a module fixture whose id and name are equal.
export const buildModule = (id: string, ...reasons: string[]) => ({
  id,
  name: id,
  reasons: reasons.map((moduleName) => ({ moduleName })),
});

// Runs a grouping case with its two colliding modules in both possible orders.
export const bothOrders = <T>(first: T, second: T, rest: T[]) => [
  [[first, second, ...rest]],
  [[second, first, ...rest]],
];

export const log = new TestLogger();
export const getContext: any = (
  {
    configDir,
    staticDirs,
    ...options
  }: { configDir?: string; staticDirs?: string[] } & Context['options'] = {} as any
) => {
  const rootPath = '/path/to/project';
  const projectRoot = path.resolve(rootPath, options.storybookBaseDir ?? '');
  return {
    log,
    options,
    turboSnap: {},
    // The paths getStorybookInfo resolves when the build script names no config or static dirs.
    storybook: {
      projectRoot,
      configDir: path.resolve(projectRoot, configDir ?? '.storybook'),
      staticDirs: (staticDirs ?? []).map((directory) => path.resolve(projectRoot, directory)),
    },
    git: { rootPath },
  };
};

afterEach(() => {
  log.info.mockReset();
  log.warn.mockReset();
  log.error.mockReset();
  log.debug.mockReset();
});

// The CSF glob a generated stories entry imports, which every module-grouping case includes.
export const csfGlobModule = buildModule(CSF_GLOB, './.storybook/generated-stories-entry.js');
