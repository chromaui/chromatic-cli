import TestLogger from '../../../testLogger';
import { hashOutOfGraphFiles, listConfigAndStaticFiles, OutOfGraphInput } from '../outOfGraphFiles';
import { InMemoryDisk, inMemoryProjectFiles } from '../projectFiles.fake';
import { SkipRule } from '../skippedFiles';

export const projectRoot = '/repo/packages/ui';

// The sweep's input over a disk supplied per test: the tree it walks and the content hash of each
// file. What the disk *means* — symlinks, cycles, absent and unreadable directories — belongs to the
// adapter and is pinned against real temporary directories in projectFiles.test.ts, so these tests
// describe only which files each section claims. The adapter reads the disk live, so a test that
// mutates its disk between two sweeps reuses the same input.
export function makeInput(
  disk: InMemoryDisk,
  overrides?: Partial<OutOfGraphInput>
): OutOfGraphInput {
  return {
    log: new TestLogger(),
    projectRoot,
    gitRoot: '/repo',
    configDir: `${projectRoot}/.storybook`,
    staticDirs: [`${projectRoot}/.storybook/static`],
    externals: [],
    projectFiles: inMemoryProjectFiles(disk),
    ...overrides,
  };
}

// The skip rule is tested on its own, so the sweep is handed one that skips nothing unless a test
// says otherwise.
export const skipNothing: SkipRule = () => undefined;

// buildManifest shares one inventory between the skip rule and the sweep; here the sweep gets its
// own. Async, so a missing main config rejects as it does in buildManifest.
export async function hashSweep(input: OutOfGraphInput, skipRule: SkipRule) {
  return hashOutOfGraphFiles(input, skipRule, listConfigAndStaticFiles(input));
}

export async function sweep(input: OutOfGraphInput) {
  const { files } = await hashSweep(input, skipNothing);
  return files;
}
