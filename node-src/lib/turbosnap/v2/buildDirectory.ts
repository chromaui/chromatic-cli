import path from 'path';

import { AbsolutePath, Module, Stats } from '../../../types';

/**
 * Moves the absolute `nameForCondition` paths of a Storybook built in another directory onto this
 * checkout. webpack names a module twice: `name` relative to the directory Storybook was built in,
 * and `nameForCondition` as an absolute path. When CI builds Storybook in one directory and runs
 * Chromatic with `--storybook-build-dir` from another, the absolute paths name files that don't
 * exist here, while the relative names still resolve. `nameForCondition` can't simply be dropped,
 * because rspack's concatenated children and webpack's match resources name their file only there.
 *
 * The build directory is read from a module whose `name` is a plain `./` path that its
 * `nameForCondition` ends with. The longest common trailing segments of the build directory and
 * `statsRoot` are dropped, so a monorepo's hoisted `node_modules` above the project moves too:
 * `/build/packages/ui` against `/repo/packages/ui` moves every path under `/build` to `/repo`.
 *
 * A file at that module's original path inside the git repository means the stats were built in
 * place, even from a directory other than `statsRoot` such as the repository root, so they are
 * returned unchanged. A build directory outside the repository that still exists on this machine
 * is another copy of the project, so its stats are still moved.
 * Otherwise the move is applied when it lands the module on a file here. A module with no file at
 * either path, such as Storybook's generated entries, says nothing and the next one is read. Stats
 * with no such module are returned unchanged.
 *
 * @param stats The stats file.
 * @param statsRoot The absolute directory relative stats paths are named from.
 * @param gitRoot The absolute root of the git repository Chromatic runs in.
 * @param isFile Whether a file exists at an absolute path in this checkout.
 *
 * @returns The stats, with `nameForCondition` paths under the build directory moved to this one.
 */
export function rebaseBuildDirectory(
  stats: Stats,
  statsRoot: AbsolutePath,
  gitRoot: AbsolutePath,
  isFile: (absolutePath: AbsolutePath) => boolean
): Stats {
  for (const { absolute, tail } of anchors(stats)) {
    const move = buildDirectoryMove(absolute.slice(0, -tail.length), statsRoot);
    const moved = move(absolute);
    const original = path.resolve(absolute);
    if (isInside(gitRoot, original) && isFile(original)) return stats;
    if (moved !== absolute && isFile(moved)) return applyMove(stats, move);
  }
  return stats;
}

function isInside(directory: AbsolutePath, absolutePath: AbsolutePath): boolean {
  const relative = path.relative(directory, absolutePath);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

// Maps a POSIX path under the build directory to the same file under this checkout, and leaves
// every other path unchanged.
function buildDirectoryMove(buildRoot: string, statsRoot: AbsolutePath) {
  const from = buildRoot.split('/');
  const to = path.resolve(statsRoot).split(path.sep);
  while (from.length > 2 && to.length > 2 && from.at(-1) === to.at(-1)) {
    from.pop();
    to.pop();
  }
  const fromPrefix = `${from.join('/')}/`;
  const toRoot = to.join(path.sep) || path.sep;
  return (absolute: string) =>
    absolute.startsWith(fromPrefix)
      ? path.join(toRoot, absolute.slice(fromPrefix.length))
      : absolute;
}

function applyMove(stats: Stats, move: (absolute: string) => string): Stats {
  const rebase = <T extends Pick<Module, 'nameForCondition'>>(named: T): T => {
    const absolute = posixNameForCondition(named);
    return absolute ? { ...named, nameForCondition: move(absolute) } : named;
  };
  return {
    ...stats,
    modules: stats.modules.map((module) => ({
      ...rebase(module),
      ...(module.modules && { modules: module.modules.map((inner) => rebase(inner)) }),
    })),
  };
}

// Every module whose `nameForCondition`, as a POSIX path, ends with its plain relative `name`; the
// part before that `tail` is the build directory.
function* anchors(stats: Stats): Generator<{ absolute: string; tail: string }> {
  for (const module of stats.modules) {
    for (const named of [module, ...(module.modules ?? [])]) {
      const absolute = posixNameForCondition(named);
      const tail = named.name.startsWith('./') ? named.name.slice(1) : undefined;
      if (absolute && tail && absolute.endsWith(tail)) yield { absolute, tail };
    }
  }
}

// A module's `nameForCondition` with forward slashes, when it is an absolute path. webpack writes
// `null` for a module that names no file, such as a require-context.
function posixNameForCondition(named: Pick<Module, 'nameForCondition'>): string | undefined {
  const name = named.nameForCondition;
  return typeof name === 'string' && path.isAbsolute(name)
    ? name.replaceAll(path.sep, '/')
    : undefined;
}
