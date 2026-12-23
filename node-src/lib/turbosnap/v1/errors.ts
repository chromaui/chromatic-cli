import { HTTPClientError } from '../../../io/httpClient';

/** Thrown instead of parsing a lockfile larger than `MAX_LOCK_FILE_SIZE` (10 MB by default). */
export class LockFileSizeExceededError extends Error {
  constructor(
    public lockfilePath: string,
    public lockfileSizeBytes: number
  ) {
    super('Lock file too large to parse');
    this.name = 'LockFileSizeExceededError';
  }
}

/**
 * Error thrown when a changed manifest has no lockfile in its own directory or any directory above
 * it, up to the repository root.
 */
export class LockFileMissingError extends Error {
  constructor(public manifestPath: string) {
    super(`No lockfile found for ${manifestPath}`);
    this.name = 'LockFileMissingError';
  }
}

/**
 * Error thrown when the npm lockfile parser returns a dependency without an exact version, such as
 * the declared range of a copy it can't place or a versionless workspace link. A change to what is
 * installed can't be seen through such an entry.
 */
export class LockFileUnresolvedError extends Error {
  constructor(
    public manifestPath: string,
    public lockfilePath: string
  ) {
    super(`Could not resolve every dependency of ${manifestPath} in ${lockfilePath}`);
    this.name = 'LockFileUnresolvedError';
  }
}

export class LockFileParseFailedError extends Error {
  constructor(
    public lockfilePath: string,
    options?: { cause?: unknown }
  ) {
    super('Failed to parse dependency graph', options);
    this.name = 'LockFileParseFailedError';
  }
}

/**
 * Error thrown when the baseline build was a local build with uncommitted changes.
 */
export class BaselineDirtyError extends Error {
  constructor(
    public commit: string,
    options?: { cause?: unknown }
  ) {
    super(`Baseline build had uncommitted changes: ${commit}`, options);
    this.name = 'BaselineDirtyError';
  }
}

/**
 * Error thrown when looking up a replacement ancestor build fails for an unknown reason.
 */
export class ReplacementFailedError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('Replacement build lookup failed', options);
    this.name = 'ReplacementFailedError';
  }
}

export class NetworkError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('Network error', options);
    this.name = 'NetworkError';
  }
}

const NETWORK_ERROR_CODES = new Set([
  'ENOTFOUND',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EAI_AGAIN',
]);

/**
 * Determine whether an unknown thrown value represents a transport-layer network failure.
 * Recognizes `HTTPClientError`, `FetchError`-shaped errors, and Node-style errors carrying a
 * known DNS/connection error code (`ENOTFOUND`, `ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`,
 * `EAI_AGAIN`) either directly or on `err.cause`.
 */
export function isNetworkError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  if (err instanceof HTTPClientError) {
    return true;
  }
  if ('name' in err && err.name === 'FetchError') {
    return true;
  }

  const errorCode = readCode(err);
  return typeof errorCode === 'string' && NETWORK_ERROR_CODES.has(errorCode);
}

function readCode(value: unknown): undefined | string {
  if (!value || typeof value !== 'object') {
    return undefined;
  }

  if ('code' in value && typeof value.code === 'string') {
    return value.code;
  }

  if ('cause' in value) {
    return readCode(value.cause);
  }

  return undefined;
}
