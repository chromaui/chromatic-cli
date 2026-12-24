import path from 'path';
import * as snykParser from 'snyk-nodejs-lockfile-parser';
import { afterEach, beforeEach, vi } from 'vitest';

import {
  createChangedPackagesGraph,
  getContext,
  isFile,
  mockTrackedFiles,
  pnpmLockfileParser,
  pnpmWorkspaceProject,
  readFileSync,
  tmpdir,
} from './dependencyMocks';

// The suites of findChangedDependencies with stats, over a pnpm workspace whose graphs each test
// describes. Importing this module registers their hooks.

// A fake dependency graph of a workspace, its own package plus its dependencies.
const fakeGraph = (name: string, dependencies: string[]) => {
  const depPkgs = dependencies.map((dep) => {
    const [, depName, version] = dep.match(/^(.+)@(.+)$/) || [];
    return { name: depName, version };
  });
  return { getDepPkgs: () => depPkgs, getPkgs: () => [{ name }, ...depPkgs] };
};

// The last name only appears as the importer of the module before it, as Vite lists
// `.storybook/preview.ts`.
export const statsWithImporter = (...names: string[]) => ({
  modules: names.slice(0, -1).map((name, id) => ({
    id,
    name,
    reasons: id === names.length - 2 ? [{ moduleName: names.at(-1) as string }] : [],
  })),
});
// Installed modules are imported by `./src/Button.tsx`, as a story's component would import them.
export const stats = (...names: string[]) => ({
  modules: names.map((name, id) => ({
    id,
    name,
    reasons: name.includes('node_modules/') ? [{ moduleName: './src/Button.tsx' }] : [],
  })),
});

// Stats where `name` is imported by each of `importers`.
export const statsWithImport = (name: string, ...importers: string[]) => ({
  modules: [
    ...stats('./src/Button.tsx').modules,
    { id: name, name, reasons: importers.map((moduleName) => ({ moduleName })) },
  ],
});

export const lodash = './../../node_modules/lodash/index.js';
// ui declares its own lodash, shared declares `sharedDeclares`, and backend bumps the hoisted copy.
export const workspaces = (sharedDeclares: string[]) => ({
  'packages/ui': { name: '@myorg/ui', head: ['react@19.0.1', 'lodash@3.10.1'] },
  'packages/shared': { name: '@myorg/shared', head: sharedDeclares },
  'packages/backend': {
    name: '@myorg/backend',
    head: ['lodash@4.17.21'],
    base: ['lodash@4.17.20'],
  },
});

// ui declares react, and backend, which the Storybook doesn't load, bumps its own.
export const reactBump = {
  'packages/ui': { name: '@myorg/ui', head: ['react@19.0.1'] },
  'packages/backend': { name: '@myorg/backend', head: ['react@19.0.2'], base: ['react@19.0.1'] },
};

const packageKey = ({ name, version }: { name: string; version: string }) => `${name}@${version}`;

const parsePnpmProject = vi.mocked(snykParser.parsePnpmProject);

// `declares` lists the packages a workspace's manifest declares, by default all of `head`.
type Graphs = Record<
  string,
  { name?: string; head: string[]; base?: string[]; declares?: string[] }
>;

// Serve each workspace's HEAD or baseline graph from the pnpm workspace parser, keyed by its
// importer and by whether the manifest was read from the baseline checkout.
// The root, which has no dependencies unless a test gives it some, changes with the lockfile.
export function mockWorkspace(workspaces: Graphs) {
  const graphs: Graphs = { '.': { name: 'root', head: [] }, ...workspaces };
  const manifestPaths = Object.keys(graphs).map((directory) =>
    directory === '.' ? 'package.json' : `${directory}/package.json`
  );
  mockTrackedFiles([...manifestPaths, 'pnpm-lock.yaml']);
  readFileSync.mockImplementation((file: string) => {
    if (file.endsWith('pnpm-lock.yaml')) return '';
    const directory =
      path.posix.relative(
        path.posix.dirname(file).startsWith(tmpdir) ? tmpdir : '/root',
        path.posix.dirname(file)
      ) || '.';
    const { name, head = [], declares = head } = graphs[directory] ?? {};
    const dependencies = Object.fromEntries(declares.map((dep) => dep.split(/(?!^)@/)));
    return JSON.stringify({ name, file, dependencies });
  });
  pnpmLockfileParser.mockReturnValue({
    importers: Object.fromEntries(Object.keys(graphs).map((directory) => [directory, {}])),
  } as any);
  pnpmWorkspaceProject.mockImplementation(async (manifest, _lockfile, _options, importer) => {
    // The parser names the root of a manifest without a name `package.json`.
    const { name = 'package.json', head, base = head } = graphs[importer];
    return fakeGraph(name, JSON.parse(manifest).file.startsWith(tmpdir) ? base : head) as any;
  });
  createChangedPackagesGraph.mockImplementation(async (from: any, to: any) => {
    // The packages one graph has that the other doesn't, by name and version.
    const fromKeys = new Set(from.getDepPkgs().map((pkg) => packageKey(pkg)));
    return {
      getDepPkgs: () => to.getDepPkgs().filter((pkg) => !fromKeys.has(packageKey(pkg))),
    } as any;
  });
}

const lockfileChange = {
  git: { packageMetadataChanges: [{ changedFiles: ['pnpm-lock.yaml'], commit: 'A' }] },
};
export const getStatsContext = () =>
  getContext({ ...lockfileChange, storybook: { projectRoot: '/root/packages/ui' } as any });

export const uiModules = [
  './src/Button.tsx',
  './../../node_modules/.pnpm/react@19.0.1/node_modules/react/index.js',
];

// Every first-party file the stats name exists unless a test says otherwise.
beforeEach(() => {
  isFile.mockReturnValue(true);
});

afterEach(() => {
  isFile.mockReset();
  readFileSync.mockReset();
  readFileSync.mockReturnValue('');
  parsePnpmProject.mockReset();
});
