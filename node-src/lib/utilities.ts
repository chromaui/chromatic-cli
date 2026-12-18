import chalk from 'chalk';
import picomatch, { Matcher } from 'picomatch';

import { Context } from '../types';

// The NUL character: git's `-z` entry separator, and the marker bundlers put in generated module ids.
export const NULL_BYTE = '\0';

export const lcfirst = (str: string) => `${str.charAt(0).toLowerCase()}${str.slice(1)}`;

export const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Rejects with `message` if `promise` hasn't settled within `ms`. The timer is unref'd, so it never
 * keeps the process alive by itself, not even while `promise` is still pending.
 *
 * @param promise The promise to race.
 * @param ms How long to wait, in milliseconds.
 * @param message The message of the error to reject with on timeout.
 *
 * @returns A promise that settles like `promise`, or rejects once `ms` has passed.
 */
export const withTimeout = <T>(
  promise: Promise<T>,
  ms: number,
  message = `Timed out after ${ms}ms`
): Promise<T> =>
  Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error(message)), ms).unref();
    }),
  ]);

export const throttle = (fn: (...args: any[]) => void, wait: number) => {
  let previous = 0;
  return (...args: any[]) => {
    const now = Date.now();
    if (now - previous >= wait) {
      previous = now;
      fn(...args);
    }
  };
};

export const rewriteErrorMessage = (err: Error, message: string) => {
  try {
    // DOMException doesn't allow setting the message, so this might fail
    err.message = message;
    return err;
  } catch {
    const error = new Error(message);
    error.stack = err.stack; // try to preserve the original stack
    return error;
  }
};

// A Map, not a plain object, so globs such as `constructor` don't read inherited properties.
const fileMatchers = new Map<string, Matcher>();
export const matchesFile = (glob: string, filepath: string) => {
  let matcher = fileMatchers.get(glob);
  if (!matcher) {
    matcher = picomatch(glob, { dot: true });
    fileMatchers.set(glob, matcher);
  }
  return matcher(filepath.replace(/^\.\//, ''));
};

export const groupUntracedFilesByGlob = (untracedFiles: NonNullable<Context['untracedFiles']>) => {
  const filesByGlob = new Map<string, string[]>();
  for (const { filepath, glob } of untracedFiles) {
    const files = filesByGlob.get(glob) ?? [];
    files.push(filepath);
    filesByGlob.set(glob, files);
  }
  return [...filesByGlob.entries()]
    .map(
      ([glob, files]) =>
        chalk`Files matching {bold ${glob}}:\n{dim →} ${files.join(chalk`\n{dim →} `)}`
    )
    .join('\n');
};

/**
 * Whether a file is a documentation file.
 *
 * @param filePath The path to the file.
 *
 * @returns True if the file is a documentation file.
 */
export function isDocumentationFile(filePath: string) {
  return ['.md', '.txt'].some((extension) => filePath.toLowerCase().endsWith(extension));
}

export const isPackageManifestFile = (filePath: string) =>
  [/(^|\/)package\.json$/].some((re) => re.test(filePath));

export const PNPM_LOCK_FILE = 'pnpm-lock.yaml';
export const SUPPORTED_LOCK_FILES = ['yarn.lock', PNPM_LOCK_FILE, 'package-lock.json'];

export const isPackageLockFile = (filePath: string) =>
  SUPPORTED_LOCK_FILES.some(
    (lockfile) => filePath === lockfile || filePath.endsWith(`/${lockfile}`)
  );

export const isPackageMetadataFile = (filePath: string) =>
  isPackageManifestFile(filePath) || isPackageLockFile(filePath);

export const redact = <T>(value: T, ...fields: string[]): T => {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => redact(item, ...fields)) as T;
  const object = { ...value };
  for (const key of Object.keys(object)) {
    object[key] = fields.includes(key) ? undefined : redact(object[key], ...fields);
  }
  return object;
};

// The credentials given to this run, from flags, options and the environment.
export const getSecrets = ({ env, flags, options }: Partial<Context>) =>
  [flags?.projectToken, options?.projectToken, options?.userToken, env?.CHROMATIC_PROJECT_TOKEN]
    .flat()
    .filter((secret): secret is string => !!secret);

// Replace every occurrence of the given secrets, or matches of global patterns, in any string inside value.
export const scrubSecrets = <T>(value: T, secrets: (string | RegExp)[]): T => {
  if (typeof value === 'string') {
    let result: string = value;
    for (const secret of secrets) result = result.replaceAll(secret, '<redacted>');
    return result as T;
  }
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => scrubSecrets(item, secrets)) as T;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, scrubSecrets(item, secrets)])
  ) as T;
};
