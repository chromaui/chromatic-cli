import { matchesFile } from '../../node-src/lib/utilities';
import type { Options } from '../../node-src/types';
import { forEachRepoFile } from './git';
import { relativeOrDot } from './shared';

/**
 * Other globs that may be what an untraced or externals glob meant: the same glob from the
 * project's directory, or anywhere in the repository.
 *
 * @param glob The glob as written.
 * @param prefix The project's directory from the repository root, or '.'.
 *
 * @returns The suggestions, most specific first.
 */
export function globSuggestions(glob: string, prefix: string) {
  const bare = glob.replace(/^\.\//, '');
  return [
    prefix === '.' ? undefined : `${prefix}/${bare}`,
    glob.startsWith('**/') ? undefined : `**/${bare}`,
  ].filter((suggestion) => suggestion !== undefined);
}

/**
 * The globs doctor may have retargeted to this one. A retarget puts a folder in front of the glob,
 * either the project's or the one folder all its matches are in, so they're its shorter paths, as
 * written or with ./ in front. Whether doctor would have suggested this glob for one is up to the
 * glob checks.
 *
 * @param glob A glob that matches files.
 *
 * @returns The globs.
 */
export function retargetCandidates(glob: string) {
  const parts = glob.split('/');
  return parts.slice(1).flatMap((_, index) => {
    const shorter = parts.slice(index + 1).join('/');
    return [shorter, `./${shorter}`];
  });
}

/**
 * Counts the repository files each untraced and externals glob, each glob it may have been
 * retargeted from, and each suggestion for those, matches, the way TurboSnap matches them, in one
 * pass over the repository.
 *
 * @param gitRoot Absolute repository root, if in a git repository.
 * @param cwd Working directory Chromatic runs from.
 * @param options The options a build would see.
 *
 * @returns Each glob's count, and the folders each `**\/` suggestion matches in.
 */
export async function countGlobMatches(
  gitRoot: string | undefined,
  cwd: string,
  options: Partial<Options>
) {
  const prefix = gitRoot ? relativeOrDot(gitRoot, cwd) : '.';
  // A matching glob's retarget candidates too, with their suggestions, so a rerun of a retarget
  // can check that doctor would have offered it.
  const globs = [...(options.untraced ?? []), ...(options.externals ?? [])]
    .flatMap((glob) => [glob, ...retargetCandidates(glob)])
    .flatMap((glob) => [glob, ...globSuggestions(glob, prefix)]);
  const counts = new Map(globs.map((glob) => [glob, 0]));
  const folders = new Map<string, Set<string>>();
  if (!gitRoot || globs.length === 0) return { globMatches: counts, globFolders: folders };
  await forEachRepoFile(
    gitRoot,
    (file) => {
      for (const glob of counts.keys()) {
        if (!matchesFile(glob, file)) continue;
        counts.set(glob, (counts.get(glob) ?? 0) + 1);
        if (glob.startsWith('**/')) {
          const folder = matchFolder(glob.slice(3), file);
          if (folder) folders.set(glob, (folders.get(glob) ?? new Set()).add(folder));
        }
      }
    },
    options
  );
  return { globMatches: counts, globFolders: folders };
}

/**
 * The shallowest folder from which a glob matches a file, such as packages for styles/*.css and
 * packages/styles/a.css.
 *
 * @param glob The glob without its leading `**\/`.
 * @param file Repository-relative path.
 *
 * @returns The folder, or undefined when there's none.
 */
function matchFolder(glob: string, file: string) {
  const parts = file.split('/');
  for (let depth = 1; depth < parts.length; depth += 1) {
    const folder = parts.slice(0, depth).join('/');
    if (matchesFile(`${folder}/${glob}`, file)) return folder;
  }
  return undefined;
}
