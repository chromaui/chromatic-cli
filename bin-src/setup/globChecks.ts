import type { Check } from './checks';
import { configFix, DoctorInput, optionName } from './doctorInput';
import { globSuggestions, retargetCandidates } from './globMatches';
import { relativeOrDot } from './shared';

/**
 * Checks that each untraced and externals glob matches files, and offers a glob that does for one
 * that matches nothing.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns One result per glob.
 */
export function globChecks(input: DoctorInput): Check[] {
  const checks: Check[] = [];
  for (const key of ['untraced', 'externals'] as const) {
    const globs = input.options[key] ?? [];
    // With every glob matching, a retarget doctor would have made to one of them is in place.
    const matching = globs.every((glob) => (input.globMatches.get(glob) ?? 0) > 0);
    for (const glob of globs) {
      const count = input.globMatches.get(glob) ?? 0;
      checks.push(
        count > 0
          ? {
              group: 'Values',
              status: 'pass',
              title: `${optionName(input, key)} ${glob} matches ${count} file${count === 1 ? '' : 's'}`,
              ...(matching && {
                inPlace: retargetedTo(input, glob).map((g) => `${key}.retarget:${g}`),
              }),
            }
          : unmatchedGlobCheck(input, key, glob)
      );
    }
  }
  return checks;
}

/**
 * The globs doctor would have retargeted to this one: those that match nothing and whose
 * suggestion, as unmatchedGlobCheck offers it, is this glob.
 *
 * @param input What doctor read.
 * @param glob A glob that matches files.
 *
 * @returns The globs.
 */
function retargetedTo(input: DoctorInput, glob: string) {
  return retargetCandidates(glob).filter((old) => {
    if ((input.globMatches.get(old) ?? 0) > 0) return false;
    const suggestion = globSuggestion(input, old);
    return suggestion?.glob === glob && !suggestion.folders;
  });
}

/**
 * A glob near an unmatched one that matches files: the same glob from this project's folder, or
 * from the one folder all its matches anywhere in the repository are in.
 *
 * @param input What doctor read.
 * @param glob The glob that matches nothing.
 *
 * @returns The suggestion, how many files it matches, and the folders when they are several.
 */
function globSuggestion(input: DoctorInput, glob: string) {
  const { globMatches, globFolders, cwd, gitRoot } = input;
  const prefix = gitRoot ? relativeOrDot(gitRoot, cwd) : '.';
  const found = globSuggestions(glob, prefix).find((c) => (globMatches.get(c) ?? 0) > 0);
  if (!found) return undefined;
  const count = globMatches.get(found) ?? 0;
  if (!found.startsWith('**/')) return { glob: found, count };
  // A `**/` glob matches in every folder, which in a monorepo includes other packages, such as
  // shared code whose changes should recapture stories. When every match is in one folder, that
  // folder's path is the suggestion; otherwise doctor names the folders but doesn't make the change.
  const folders = [...(globFolders.get(found) ?? [])].sort();
  if (folders.length === 1) return { glob: `${folders[0]}/${found.slice(3)}`, count };
  return { glob: found, count, folders };
}

/**
 * The warning for a glob that matches no files, with a glob that does if there is one.
 *
 * @param input What doctor read.
 * @param key The option the glob is in.
 * @param glob The glob.
 *
 * @returns The check.
 */
function unmatchedGlobCheck(
  input: DoctorInput,
  key: 'untraced' | 'externals',
  glob: string
): Check {
  const suggestion = globSuggestion(input, glob);
  const folders = suggestion?.folders;
  const shown = folders?.slice(0, 3).join(', ');
  const where = folders
    ? `, in ${folders.length > 3 ? `${shown} and ${folders.length - 3} more folders` : shown}`
    : '';
  return {
    group: 'Values',
    status: 'warn',
    title: `${optionName(input, key)} ${glob} matches no files`,
    detail: `Globs are matched from the repository root.${suggestion ? ` ${suggestion.glob} matches ${suggestion.count}${where}.` : ''}`,
    fix:
      suggestion && !folders
        ? configFix(
            input,
            key,
            `${key}.retarget:${glob}`,
            `Change ${key} ${glob} to ${suggestion.glob}`,
            (json) => {
              json[key] = json[key].map((g: string) => (g === glob ? suggestion.glob : g));
            }
          )
        : undefined,
  };
}
