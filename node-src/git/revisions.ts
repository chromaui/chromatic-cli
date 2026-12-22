import { GitError } from './gitError';

/**
 * Reject a value from outside the CLI, such as a branch name, that git would read as an option
 * (`--output=<file>`) rather than a revision. `--end-of-options` would do the same, but needs git
 * 2.24.
 *
 * @param revision The revision to check.
 */
export function assertNotOption(revision: string) {
  if (revision.startsWith('-')) {
    throw new Error(`Invalid revision '${revision}'`);
  }
}

/** Git can't resolve a ref from outside the CLI, such as a branch that only exists on a remote. */
export class MissingReferenceError extends GitError {
  readonly ref: string;

  /**
   * @param reference The ref git couldn't find.
   * @param failure The failure git reported it in.
   */
  constructor(reference: string, failure: GitError) {
    super('missing-reference', failure.command, `Git can't find '${reference}'`, {
      cause: failure,
      exitCode: failure.exitCode,
      stderr: failure.stderr,
    });
    this.name = 'MissingReferenceError';
    this.ref = reference;
  }
}

/**
 * Whether a value is a commit SHA, full or abbreviated. Commits read back from the index are only
 * passed to git when they are.
 *
 * @param commit The value to check.
 *
 * @returns True if the value is a hexadecimal SHA.
 */
export function isCommitSha(commit: string) {
  return /^[\da-f]+$/i.test(commit);
}

/** A commit's SHA, full or abbreviated, as git or the index gave it. Build one with `Sha.parse`. */
export type Sha = string & { readonly __brand: 'Sha' };

export const Sha = {
  /**
   * Accept a commit from outside git, such as one the index sent, only if it is a SHA.
   *
   * @param value The value to check.
   *
   * @returns The value, unchanged, or undefined if it isn't hexadecimal.
   */
  parse: (value: string): Sha | undefined => (isCommitSha(value) ? (value as Sha) : undefined),
};

/** A ref git can't read as an option, such as a branch name. Build one with `Reference.from`. */
export type Reference = string & { readonly __brand: 'Reference' };

export const Reference = {
  /**
   * Accept a ref, such as a branch name from the user or a revision expression like `<sha>^@`.
   *
   * @param value The ref.
   *
   * @returns The value, unchanged. Throws "Invalid revision" if it starts with `-`.
   */
  from: (value: string): Reference => {
    assertNotOption(value);
    return value as Reference;
  },
};

/** A commit or a ref: anything git resolves to a commit. */
export type Revision = Sha | Reference;
