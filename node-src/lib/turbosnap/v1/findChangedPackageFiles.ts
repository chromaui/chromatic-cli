import { readFileAt, Reference } from '../../../git';
import { Deps } from '../../../types';
import { isPackageMetadataFile } from '../../utilities';

// TODO: refactor this function
// eslint-disable-next-line complexity
const isEqual = (left: unknown = {}, right: unknown = {}) => {
  if (typeof left !== typeof right) {
    return false;
  }

  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null) {
    return left === right;
  }

  const entriesA = Object.entries(left).sort((a, b) => a[0].localeCompare(b[0]));
  const entriesB = Object.entries(right).sort((a, b) => a[0].localeCompare(b[0]));

  if (entriesA.length !== entriesB.length) {
    return false;
  }

  // depends on always having consistent ordering of keys
  for (const [index, [keyA, valueA]] of entriesA.entries()) {
    const [keyB, valueB] = entriesB[index];

    // values might be objects, so recursively compare
    if (keyA !== keyB || !isEqual(valueA, valueB)) {
      return false;
    }
  }

  return true;
};

const dependencyFields = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'dependenciesMeta',
  'peerDependenciesMeta',
  'overrides',
  'optionalDependencies',
  'resolutions',
  // most pnpm.* configs are dependency-related: https://pnpm.io/package_json#pnpmoverrides
  'pnpm',
];
const arePackageDependenciesEqual = (
  packageJsonA: Record<string, unknown>,
  packageJsonB: Record<string, unknown>
) => dependencyFields.every((field) => isEqual(packageJsonA[field], packageJsonB[field]));

// Reads files with `readFileAt`, which runs at most two `git show` at once. It caches the pending
// HEAD read, so baselines comparing against the same HEAD manifest share one read instead of each
// starting their own before the first finishes. A failed HEAD read stays cached on purpose: the
// failed comparison already counts the file as changed, so a retry can't change the result.
// Baseline copies aren't cached, so each can be garbage-collected once its comparison is done.
type GitFileReader = (fileName: string, commit?: string) => Promise<string>;

const createGitFileReader = ({ repository }: Pick<Deps, 'repository'>): GitFileReader => {
  const reads = new Map<string, Promise<string>>();
  return (fileName, commit = 'HEAD') => {
    const revision = Reference.from(commit);
    const key = `${commit}:${fileName}`;
    let read = reads.get(key);
    if (!read) {
      read = readFileAt(repository, revision, fileName);
      if (commit === 'HEAD') reads.set(key, read);
    }
    return read;
  };
};

// Filters a list of manifest files by whether they have dependency-related changes compared to
// their counterpart from another (baseline) commit.
const getManifestFilesWithChangedDependencies = async (
  readGitFile: GitFileReader,
  manifestFiles: string[],
  commit: string
) => {
  const withChangedDependencies = await Promise.all(
    manifestFiles.map(async (fileName) => {
      try {
        // Queue both reads together, so HEAD reads don't wait behind every baseline's read.
        const [base, head] = await Promise.all([
          readGitFile(fileName, commit),
          readGitFile(fileName),
        ]);

        if (!base || !head) {
          throw new Error('Failed to read git file');
        }

        return arePackageDependenciesEqual(JSON.parse(base), JSON.parse(head)) ? [] : [fileName];
      } catch {
        // Consider the dependencies changed if we failed to compare files.
        return [fileName];
      }
    })
  );
  return withChangedDependencies.flat();
};

// Yields a list of package.json files with dependency-related changes compared to the baseline.
export const findChangedPackageFiles = async (
  ctx: Pick<Deps, 'repository'>,
  packageMetadataChanges: { changedFiles: string[]; commit: string }[]
) => {
  const readGitFile = createGitFileReader(ctx);
  const changedManifestFiles = await Promise.all(
    packageMetadataChanges.map(({ changedFiles, commit }) => {
      const changedManifestFiles = changedFiles.filter((f) => isPackageMetadataFile(f));
      if (changedManifestFiles.length === 0) return [];
      return getManifestFilesWithChangedDependencies(readGitFile, changedManifestFiles, commit);
    })
  );
  // Remove duplicate entries (in case multiple ancestor builds changed the same package.json)
  return [...new Set(changedManifestFiles.flat())];
};
