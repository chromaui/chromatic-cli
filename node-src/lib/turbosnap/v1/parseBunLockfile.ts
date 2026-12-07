import { readFileSync } from 'fs';

import { DepGraphBuilder } from '@snyk/dep-graph';

import { LockFileParseFailedError } from './errors';

/** Bun lockfile versions we know how to read. Unknown versions fail closed. */
const SUPPORTED_BUN_LOCKFILE_VERSIONS = new Set([0, 1, 2]);

type BunPackageEntry = unknown;

/**
 * Build a flat dependency graph from a Bun text lockfile (`bun.lock`).
 *
 * Snyk's `nodejs-lockfile-parser` does not support Bun and will not add a builder
 * (see snyk/nodejs-lockfile-parser#330). TurboSnap only needs package *names* for
 * `compareBaseline`, so a flat graph of resolved identities from `packages` is enough.
 *
 * @param absoluteManifestPath Absolute path to the `package.json` for the root node.
 * @param absoluteLockfilePath Absolute path to `bun.lock`.
 *
 * @returns A Snyk `DepGraph` of resolved packages.
 */
export function parseBunLockfile(absoluteManifestPath: string, absoluteLockfilePath: string) {
  try {
    const manifest = JSON.parse(readFileSync(absoluteManifestPath, 'utf8')) as {
      name?: string;
      version?: string;
    };
    const lockfile = parseBunLockJson(readFileSync(absoluteLockfilePath, 'utf8'));

    if (!SUPPORTED_BUN_LOCKFILE_VERSIONS.has(lockfile.lockfileVersion)) {
      throw new Error(
        `Unsupported bun.lock lockfileVersion ${String(lockfile.lockfileVersion)}; expected 0, 1, or 2`
      );
    }

    const rootPkg = {
      name: typeof manifest.name === 'string' && manifest.name ? manifest.name : 'root',
      version: typeof manifest.version === 'string' && manifest.version ? manifest.version : '0.0.0',
    };

    const builder = new DepGraphBuilder({ name: 'bun' }, rootPkg);
    const seen = new Set<string>();
    const packages = bunPackagesMap(lockfile.packages);

    for (const [key, entry] of Object.entries(packages)) {
      const identity = resolvedIdentityFromBunEntry(key, entry);
      if (!identity) {
        throw new Error(`bun.lock has an unresolvable package entry for "${key}"`);
      }

      const nodeId = `${identity.name}@${identity.version}`;
      if (seen.has(nodeId)) continue;
      seen.add(nodeId);

      builder.addPkgNode(identity, nodeId);
      builder.connectDep(builder.rootNodeId, nodeId);
    }

    return builder.build();
  } catch (error) {
    throw new LockFileParseFailedError(absoluteLockfilePath, { cause: error });
  }
}

/**
 * Parse Bun's JSONC lockfile text (trailing commas and line/block comments).
 */
export function parseBunLockJson(text: string): {
  lockfileVersion: number;
  packages?: unknown;
} {
  const parsed = JSON.parse(stripJsonc(text)) as {
    lockfileVersion?: unknown;
    packages?: unknown;
  };

  if (typeof parsed.lockfileVersion !== 'number') {
    throw new Error('bun.lock is missing a numeric lockfileVersion');
  }

  return {
    lockfileVersion: parsed.lockfileVersion,
    packages: parsed.packages,
  };
}

/**
 * Validate the `packages` section of a Bun lockfile. A lockfile whose package map is
 * missing or malformed must fail closed (the caller bails to a full capture) rather
 * than silently produce an empty graph that looks like "nothing changed".
 */
function bunPackagesMap(packages: unknown): Record<string, BunPackageEntry> {
  if (!packages || typeof packages !== 'object' || Array.isArray(packages)) {
    throw new Error('bun.lock is missing a valid packages map');
  }
  return packages as Record<string, BunPackageEntry>;
}

/**
 * Extract `{ name, version }` from a Bun `packages` map entry.
 * Element 0 is the resolved identity (`name@version`, or `name@protocol:…`).
 */
export function resolvedIdentityFromBunEntry(
  key: string,
  entry: BunPackageEntry
): { name: string; version: string } | undefined {
  const ident =
    Array.isArray(entry) && entry.length > 0 && typeof entry[0] === 'string' && entry[0]
      ? entry[0]
      : key;
  const identity = splitNameVersion(ident);
  if (!identity) return undefined;

  if (!isGitSpec(identity.version)) return identity;

  // A Git dependency's identity must include the resolved revision, or a commit move
  // that keeps the same spec would look like "no change". Bun persists the revision
  // in the entry's `.bun-tag` element (the commit SHA for `git`, `<owner>-<repo>-<sha>`
  // for `github`); newer lockfiles also append it to the spec after `#`.
  const revision = resolvedGitRevision(identity.version, entry);
  if (!revision) return undefined;

  const spec = identity.version.split('#')[0];
  return { name: identity.name, version: `${spec}#${revision}` };
}

/** Whether a Bun resolution spec points at a Git repository rather than a registry. */
function isGitSpec(spec: string): boolean {
  return /^(github|gitlab|bitbucket):/.test(spec) || /^git(\+|:)/.test(spec);
}

/**
 * Extract the resolved Git revision from a Bun package entry: the `.bun-tag` element
 * when present, otherwise the `#<revision>` fragment of the resolved spec.
 */
function resolvedGitRevision(spec: string, entry: BunPackageEntry): string | undefined {
  if (Array.isArray(entry)) {
    for (const element of entry.slice(1)) {
      // The `.bun-tag` is the only bare string element of a Git entry besides the
      // integrity hash, which is prefixed with its algorithm (e.g. `sha512-…`).
      if (typeof element === 'string' && element && !/^sha\d+-/.test(element)) {
        return spec.startsWith('github:') ? element.split('-').pop() : element;
      }
    }
  }

  const fragment = spec.split('#')[1];
  return fragment || undefined;
}

function splitNameVersion(ident: string): { name: string; version: string } | undefined {
  if (!ident) return undefined;

  if (ident.startsWith('@')) {
    const at = ident.indexOf('@', 1);
    if (at <= 0) return undefined;
    const name = ident.slice(0, at);
    const version = ident.slice(at + 1);
    if (!name || !version) return undefined;
    return { name, version };
  }

  const at = ident.indexOf('@');
  if (at <= 0) return undefined;
  const name = ident.slice(0, at);
  const version = ident.slice(at + 1);
  if (!name || !version) return undefined;
  return { name, version };
}

/**
 * Strip JSONC comments and trailing commas without disturbing string contents.
 */
export function stripJsonc(text: string): string {
  let result = '';
  let i = 0;
  let inString = false;
  let escaped = false;

  while (i < text.length) {
    const ch = text[i];

    if (inString) {
      result += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      result += ch;
      i += 1;
      continue;
    }

    if (ch === '/' && text[i + 1] === '/') {
      i += 2;
      while (i < text.length && text[i] !== '\n') i += 1;
      continue;
    }

    if (ch === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }

    if (ch === ',') {
      // A comma is trailing when only whitespace and comments separate it from the
      // closing delimiter; the comments are stripped by the main loop either way.
      let j = i + 1;
      for (;;) {
        while (j < text.length && /\s/.test(text[j])) j += 1;
        if (text[j] === '/' && text[j + 1] === '/') {
          j += 2;
          while (j < text.length && text[j] !== '\n') j += 1;
          continue;
        }
        if (text[j] === '/' && text[j + 1] === '*') {
          j += 2;
          while (j < text.length && !(text[j] === '*' && text[j + 1] === '/')) j += 1;
          j += 2;
          continue;
        }
        break;
      }
      if (text[j] === '}' || text[j] === ']') {
        i += 1;
        continue;
      }
    }

    result += ch;
    i += 1;
  }

  return result;
}
