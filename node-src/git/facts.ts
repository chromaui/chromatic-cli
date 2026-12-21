import type { Logger } from '../lib/log';
import type { CloneDepth, CloneFilter } from '../types';
import {
  getBranch,
  getRepositoryRoot,
  getSlug,
  getUncommittedHash,
  getUserEmail,
  getVersion,
  hasPreviousCommit,
} from './checkoutFacts';
import { type Commit, getCommit } from './history';
import {
  getCloneDepth,
  getCloneFilter,
  getCommittedFileCount,
  getNumberOfCommitters,
  getRepositoryCreationDate,
  getShallowBoundaryCommits,
  getStorybookCreationDate,
} from './metadataFacts';
import { Repository, settingsOf } from './repository';

/**
 * Everything `describeCheckout` can tell about a checkout. A fact that can be undefined is one a
 * build can go without: a reader wrapped in `orUndefined` logs the failure and leaves it undefined,
 * and the four metadata readers return undefined on their own, without a log. Every other fact's
 * failure throws.
 */
interface CheckoutFacts {
  version: string;
  commit: Commit;
  /** `HEAD` when HEAD is detached. */
  branch: string;
  hasPreviousCommit: boolean;
  userEmail: string | undefined;
  uncommittedHash: string | undefined;
  rootPath: string;
  // These four only describe the project to Chromatic, so they never fail: each is undefined
  // instead, after at most 5 seconds.
  repositoryCreatedAt: Date | undefined;
  storybookCreatedAt: Date | undefined;
  committerCount: number | undefined;
  appFileCount: number | undefined;
  slug: string | undefined;
  /** Only describes the clone and marks shallow boundaries, so a build keeps going without it. */
  cloneDepth: CloneDepth | undefined;
  cloneFilter: CloneFilter;
  /** The commits whose parents a shallow clone didn't fetch, or none in a full clone. */
  shallowBoundaryCommits: string[] | undefined;
}

type FactName = keyof CheckoutFacts;

/** What facts other than the checkout itself need. */
interface FactParameters {
  /** Files the CLI writes, which `uncommittedHash` leaves out. */
  ignoredFiles?: (string | undefined)[];
  /** Where Storybook's config lives, for `storybookCreatedAt`. `.storybook` when unset. */
  storybookConfigDir?: string;
}

/** The requested facts. */
export type Described<R extends readonly FactName[]> = Pick<CheckoutFacts, R[number]>;

type Reader<T> = (repository: Repository, parameters: FactParameters) => Promise<T>;

interface FactDefinition<T> {
  read: Reader<T>;
  /** The parameters the fact reads, so a request with others doesn't reuse its memoized value. */
  key?: (parameters: FactParameters) => string;
}

/**
 * Read a fact a build can go without: a failure is logged and leaves it undefined. The fact is
 * memoized, so this logs once per repository however often the fact is requested.
 *
 * @param read The fact's reader, which throws when git fails.
 * @param logFailure How the failure is logged.
 *
 * @returns A reader that never throws.
 */
function orUndefined<T>(
  read: Reader<T>,
  logFailure: (log: Logger, error: unknown) => void
): Reader<T | undefined> {
  return async (repository, parameters) => {
    try {
      return await read(repository, parameters);
    } catch (error) {
      logFailure(settingsOf(repository).log, error);
      return undefined;
    }
  };
}

// Each fact's reader, and what its failure does, is written once here. The commands are in
// `checkoutFacts.ts` and `metadataFacts.ts`, and `getCommit` in `history.ts`.
const FACTS: { [K in FactName]: FactDefinition<CheckoutFacts[K]> } = {
  version: { read: (repository) => getVersion(repository) },
  commit: { read: (repository) => getCommit(repository) },
  branch: { read: (repository) => getBranch(repository) },
  hasPreviousCommit: { read: (repository) => hasPreviousCommit(repository) },
  userEmail: {
    read: orUndefined(
      (repository) => getUserEmail(repository),
      (log, error) => log.debug('Failed to retrieve Git user email', error)
    ),
  },
  uncommittedHash: {
    read: orUndefined(
      (repository, { ignoredFiles }) => getUncommittedHash(repository, ignoredFiles),
      (log, error) => log.warn('Failed to retrieve uncommitted files hash', error)
    ),
    key: ({ ignoredFiles }) => JSON.stringify(ignoredFiles),
  },
  rootPath: { read: (repository) => getRepositoryRoot(repository) },
  repositoryCreatedAt: { read: (repository) => getRepositoryCreationDate(repository) },
  storybookCreatedAt: {
    read: (repository, { storybookConfigDir }) =>
      getStorybookCreationDate(repository, storybookConfigDir),
    key: ({ storybookConfigDir }) => JSON.stringify(storybookConfigDir),
  },
  committerCount: { read: (repository) => getNumberOfCommitters(repository) },
  appFileCount: {
    read: (repository) =>
      getCommittedFileCount(repository, ['page', 'screen'], ['js', 'jsx', 'ts', 'tsx']),
  },
  slug: {
    read: orUndefined(
      (repository) => getSlug(repository),
      (log, error) => log.debug('Failed to retrieve Git repository slug', error)
    ),
  },
  cloneDepth: {
    read: orUndefined(
      (repository) => getCloneDepth(repository),
      (log, error) => log.debug({ err: error }, 'Failed to detect clone depth')
    ),
  },
  // `getCloneFilter` reads any failure, such as the missing key of a full clone, as `full`.
  cloneFilter: { read: (repository) => getCloneFilter(repository) },
  shallowBoundaryCommits: {
    // Only a shallow clone has a boundary, so a full clone, or one whose depth is unknown, runs no git.
    read: orUndefined(
      async (repository, parameters) =>
        (await readFact(repository, 'cloneDepth', parameters)) === 'shallow'
          ? getShallowBoundaryCommits(repository)
          : [],
      (log, error) => log.debug({ err: error }, 'Failed to retrieve shallow boundary commits')
    ),
  },
};

// Facts don't change while the checkout doesn't, so each repository reads each one once.
const memo = new WeakMap<Repository, Map<string, Promise<unknown>>>();

/**
 * Forget the facts read so far, after something changed the checkout, such as checking out
 * another commit.
 *
 * @param repository The repository whose checkout changed.
 */
export function forgetFacts(repository: Repository) {
  memo.delete(repository);
}

function readFact<K extends FactName>(
  repository: Repository,
  name: K,
  parameters: FactParameters
): Promise<CheckoutFacts[K]> {
  const fact: FactDefinition<CheckoutFacts[K]> = FACTS[name];
  const key = fact.key ? `${name}:${fact.key(parameters)}` : name;
  let facts = memo.get(repository);
  if (!facts) {
    facts = new Map();
    memo.set(repository, facts);
  }
  let value = facts.get(key) as Promise<CheckoutFacts[K]> | undefined;
  if (!value) {
    value = (async () => fact.read(repository, parameters))();
    facts.set(key, value);
  }
  return value;
}

/**
 * Describe the checkout: read each requested fact with git, one at a time in the order the request
 * lists them, so a failure names the first one that fails.
 *
 * @param repository The repository to describe.
 * @param request The facts to read, and what some facts need.
 * @param request.facts The facts, in the order to read them.
 *
 * @returns The facts. Throws the first failure of a fact that can't be undefined.
 */
export async function describeCheckout<const R extends readonly FactName[]>(
  repository: Repository,
  { facts, ...parameters }: FactParameters & { facts: R }
): Promise<Described<R>> {
  const described: Partial<Record<FactName, unknown>> = {};
  for (const name of facts) {
    described[name] = await readFact(repository, name, parameters);
  }
  return described as Described<R>;
}
