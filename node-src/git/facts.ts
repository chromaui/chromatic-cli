import type { Logger } from '../lib/log';
import type { CloneDepth, CloneFilter } from '../types';
import type { GitDeps } from './execGit';
import {
  getBranch,
  getCloneDepth,
  getCloneFilter,
  getCommit,
  getCommittedFileCount,
  getNumberOfCommitters,
  getRepositoryCreationDate,
  getRepositoryRoot as getRepositoryRootWithDeps,
  getShallowBoundaryCommits,
  getSlug,
  getStorybookCreationDate,
  getUncommittedHash,
  getUserEmail,
  getVersion,
  hasPreviousCommit,
} from './git';
import { gitDeps, Repository, settingsOf } from './repository';

/** The latest commit's SHA, date in milliseconds, and author. */
export type Commit = Awaited<ReturnType<typeof getCommit>>;

/** Everything `describeCheckout` can tell about a checkout. */
interface CheckoutFacts {
  version: string;
  commit: Commit;
  /** `HEAD` when HEAD is detached. */
  branch: string;
  hasPreviousCommit: boolean;
  userEmail: string;
  uncommittedHash: string;
  rootPath: string;
  // These four only describe the project to Chromatic, so they never fail, whatever their policy:
  // each is undefined instead, after at most 5 seconds.
  repositoryCreatedAt: Date | undefined;
  storybookCreatedAt: Date | undefined;
  committerCount: number | undefined;
  appFileCount: number | undefined;
  slug: string | undefined;
  cloneDepth: CloneDepth;
  cloneFilter: CloneFilter;
  /** The commits whose parents a shallow clone didn't fetch, or none in a full clone. */
  shallowBoundaryCommits: string[];
}

type FactName = keyof CheckoutFacts;

/**
 * Whether a fact's failure fails the call (`required`), or is logged and leaves the fact undefined
 * (`optional`).
 */
type FactPolicy = 'required' | 'optional';

/**
 * The facts to read, in order, and each one's policy. Facts run one at a time in the order of the
 * keys, so the first one that fails is the first in the request. An optional fact's failure is
 * reported once per repository, however often it is requested.
 */
export type FactRequest = Readonly<Partial<Record<FactName, FactPolicy>>>;

/** What facts other than the checkout itself need. */
interface FactParameters {
  /** Files the CLI writes, which `uncommittedHash` leaves out. */
  ignoredFiles?: (string | undefined)[];
  /** Where Storybook's config lives, for `storybookCreatedAt`. `.storybook` when unset. */
  storybookConfigDir?: string;
}

/** The requested facts. An optional fact that failed is undefined, and its error is in `failures`. */
export type Described<R extends FactRequest> = {
  [K in keyof R & FactName]: R[K] extends 'required'
    ? CheckoutFacts[K]
    : CheckoutFacts[K] | undefined;
} & { failures: Partial<Record<FactName, unknown>> };

interface FactDefinition<T> {
  read: (deps: GitDeps, parameters: FactParameters, repository: Repository) => Promise<T>;
  /** The parameters the fact reads, so a request with others doesn't reuse its memoized value. */
  key?: (parameters: FactParameters) => string;
  /** How an optional fact reports that it failed. Without this, it fails silently. */
  logFailure?: (log: Logger, error: unknown) => void;
}

// Each fact's reader, and how its failure is reported, is written once here. The commands, and the
// metadata facts' failure handling, live in `git.ts` until the last step of the refactor moves them
// into this module.
const FACTS: { [K in FactName]: FactDefinition<CheckoutFacts[K]> } = {
  version: { read: (deps) => getVersion(deps) },
  commit: { read: (deps) => getCommit(deps) },
  branch: { read: (deps) => getBranch(deps) },
  hasPreviousCommit: { read: (deps) => hasPreviousCommit(deps) },
  userEmail: {
    read: (deps) => getUserEmail(deps),
    logFailure: (log, error) => log.debug('Failed to retrieve Git user email', error),
  },
  uncommittedHash: {
    read: (deps, { ignoredFiles }) => getUncommittedHash(deps, ignoredFiles),
    key: ({ ignoredFiles }) => JSON.stringify(ignoredFiles),
    logFailure: (log, error) => log.warn('Failed to retrieve uncommitted files hash', error),
  },
  rootPath: { read: (deps) => getRepositoryRootWithDeps(deps) },
  repositoryCreatedAt: { read: (deps) => getRepositoryCreationDate(deps) },
  storybookCreatedAt: {
    read: (deps, { storybookConfigDir }) =>
      getStorybookCreationDate({ ...deps, options: { ...deps.options, storybookConfigDir } }),
    key: ({ storybookConfigDir }) => JSON.stringify(storybookConfigDir),
  },
  committerCount: { read: (deps) => getNumberOfCommitters(deps) },
  appFileCount: {
    read: (deps) => getCommittedFileCount(deps, ['page', 'screen'], ['js', 'jsx', 'ts', 'tsx']),
  },
  slug: { read: (deps) => getSlug(deps) },
  cloneDepth: {
    read: (deps) => getCloneDepth(deps),
    logFailure: (log, error) => log.debug({ err: error }, 'Failed to detect clone depth'),
  },
  cloneFilter: {
    read: (deps) => getCloneFilter(deps),
    logFailure: (log, error) => log.debug({ err: error }, 'Failed to detect clone filter'),
  },
  shallowBoundaryCommits: {
    // Only a shallow clone has a boundary, so a full clone, or one whose depth is unknown, runs no git.
    read: async (deps, parameters, repository) =>
      (await readFact(repository, 'cloneDepth', parameters).catch(() => undefined)) === 'shallow'
        ? getShallowBoundaryCommits(deps)
        : [],
    logFailure: (log, error) =>
      log.debug({ err: error }, 'Failed to retrieve shallow boundary commits'),
  },
};

interface MemoizedFact {
  value: Promise<unknown>;
  /** Whether an optional request already reported its failure. */
  reported?: boolean;
}

// Facts don't change while the checkout doesn't, so each repository reads each one once.
const memo = new WeakMap<Repository, Map<string, MemoizedFact>>();

/**
 * Forget the facts read so far, after something changed the checkout, such as checking out
 * another commit.
 *
 * @param repository The repository whose checkout changed.
 */
export function forgetFacts(repository: Repository) {
  memo.delete(repository);
}

function memoizedFact(repository: Repository, name: FactName, parameters: FactParameters) {
  const fact: FactDefinition<unknown> = FACTS[name];
  const key = fact.key ? `${name}:${fact.key(parameters)}` : name;
  let facts = memo.get(repository);
  if (!facts) {
    facts = new Map();
    memo.set(repository, facts);
  }
  let memoized = facts.get(key);
  if (!memoized) {
    memoized = { value: (async () => fact.read(gitDeps(repository), parameters, repository))() };
    facts.set(key, memoized);
  }
  return memoized;
}

function readFact<K extends FactName>(
  repository: Repository,
  name: K,
  parameters: FactParameters
): Promise<CheckoutFacts[K]> {
  return memoizedFact(repository, name, parameters).value as Promise<CheckoutFacts[K]>;
}

/**
 * Describe the checkout: read each requested fact with git, in the order the request lists them.
 *
 * @param repository The repository to describe.
 * @param request The facts to read, with each one's policy, and what some facts need.
 * @param request.facts The facts, in the order to read them.
 *
 * @returns The facts. Throws the first required fact's failure.
 */
export async function describeCheckout<R extends FactRequest>(
  repository: Repository,
  { facts, ...parameters }: FactParameters & { facts: R }
): Promise<Described<R>> {
  const { log } = settingsOf(repository);
  const described: Partial<Record<FactName, unknown>> = {};
  const failures: Partial<Record<FactName, unknown>> = {};
  for (const [name, policy] of Object.entries(facts) as [FactName, FactPolicy | undefined][]) {
    if (!policy) continue;
    const memoized = memoizedFact(repository, name, parameters);
    try {
      described[name] = await memoized.value;
    } catch (error) {
      if (policy === 'required') throw error;
      if (!memoized.reported) {
        memoized.reported = true;
        FACTS[name].logFailure?.(log, error);
      }
      failures[name] = error;
      described[name] = undefined;
    }
  }
  return { ...described, failures } as Described<R>;
}

/**
 * The repository's root directory, with `git rev-parse --show-toplevel`. Unlike `describeCheckout`'s
 * `rootPath`, it isn't memoized: git runs on every call.
 *
 * @param repository The repository.
 *
 * @returns The absolute path of the root.
 */
export function getRepositoryRoot(repository: Repository): Promise<string> {
  return getRepositoryRootWithDeps(gitDeps(repository));
}
