import { readFileAt, Reference } from '../../../git';
import { Deps } from '../../../types';
import { isPackageMetadataFile } from '../../utilities';

function isEqual(left: unknown = {}, right: unknown = {}): boolean {
  if (typeof left !== typeof right) {
    return false;
  }

  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null) {
    return left === right;
  }

  return areEntriesEqual(left, right);
}

function areEntriesEqual(left: object, right: object) {
  const entriesA = Object.entries(left).sort((a, b) => a[0].localeCompare(b[0]));
  const entriesB = Object.entries(right).sort((a, b) => a[0].localeCompare(b[0]));

  if (entriesA.length !== entriesB.length) {
    return false;
  }

  // depends on always having consistent ordering of keys
  for (const [index, [keyA, valueA]] of entriesA.entries()) {
    const [keyB, valueB] = entriesB[index];

    if (keyA !== keyB || !isEqual(valueA, valueB)) {
      return false;
    }
  }

  return true;
}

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

// Keeps the files whose dependency fields differ from the baseline commit's copy. A lockfile that
// isn't JSON fails to parse and so always counts as changed, while an npm `package-lock.json` v3
// has none of those fields at the top level, so when both copies read and parse it never does.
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

// Lists the changed manifests and lockfiles whose dependency fields differ from any baseline.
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
  return [...new Set(changedManifestFiles.flat())];
};
