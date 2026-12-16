import { readFileSync } from 'fs';
import path from 'path';
import semver from 'semver';

import { Context, HashBasedTurboSnap, Stats } from '../../types';
import {
  readInstalledPackage,
  readInstalledVersion,
} from '../installedPackages/readInstalledVersion';
import { VITE_STORIES_ENTRY_FILES } from './v2/storyDetection';

const VITE_BUILDER = '@storybook/builder-vite';

// The builder-vite releases whose stats plugin drops every module ID that starts with `\0`, such as
// Vite virtual modules and Rollup's CommonJS proxies. 10.6.8 rewrote the plugin to keep them.
// Prereleases are left out, so 11.0 alphas that still drop them get no hint.
const DROPS_VIRTUAL_MODULES = '<10.6.8';

/**
 * Names an outdated `@storybook/builder-vite` on a TurboSnap 2.0 bail it can cause. The Index bails
 * with `NO_ANCESTOR_CONFIGURATION_MATCH` when one of the files behind a dropped module changes.
 *
 * @param ctx The context; see `findOutdatedViteBuilder`.
 * @param stats The preview stats the build wrote.
 * @param hashBased The Index's TurboSnap 2.0 decision, if it applied 2.0.
 *
 * @returns The decision, with `outdatedViteBuilder` set when that bail and builder apply.
 */
export function withOutdatedViteBuilder(
  ctx: Pick<Context, 'log' | 'storybook' | 'sourceDir'>,
  stats: Stats,
  hashBased: HashBasedTurboSnap | undefined
): HashBasedTurboSnap | undefined {
  if (hashBased?.bailReason !== 'NO_ANCESTOR_CONFIGURATION_MATCH') return hashBased;
  const outdatedViteBuilder = findOutdatedViteBuilder(ctx, stats);
  return outdatedViteBuilder ? { ...hashBased, outdatedViteBuilder } : hashBased;
}

/**
 * Finds a `@storybook/builder-vite` release old enough to leave Vite's `\0` modules out of
 * `preview-stats.json`. The files behind those modules then have no importer in the stats, so
 * TurboSnap 2.0 can treat them as affecting every story and bail when one changes.
 *
 * The builder resolves from the framework's own directory first, because Storybook's Vite
 * frameworks depend on it directly and strict installs such as pnpm don't expose it to the project.
 * A prebuilt Storybook's `project.json` names the builder in place of the framework, so the
 * framework it names is tried as well.
 *
 * @param ctx The context, for the logger and the Storybook's config directory and framework.
 * @param ctx.sourceDir The built Storybook, whose `project.json` names its framework.
 * @param stats The preview stats the build wrote.
 *
 * @returns The installed builder-vite version when the stats came from it and it is a release
 * before 10.6.8, otherwise undefined.
 */
function findOutdatedViteBuilder(
  ctx: Pick<Context, 'log' | 'storybook' | 'sourceDir'>,
  stats: Stats
): string | undefined {
  const writtenByViteBuilder = stats.modules.some((module) =>
    VITE_STORIES_ENTRY_FILES.has(module.name)
  );
  if (!writtenByViteBuilder) return undefined;

  const version = readViteBuilderVersion(ctx);
  return version && semver.satisfies(version, DROPS_VIRTUAL_MODULES) ? version : undefined;
}

function readViteBuilderVersion({
  log,
  storybook,
  sourceDir,
}: Pick<Context, 'log' | 'storybook' | 'sourceDir'>) {
  const frameworks = new Set([storybook.builder?.name, readProjectJsonFramework(sourceDir)]);
  for (const name of frameworks) {
    if (!name || name === VITE_BUILDER) continue;
    const framework = readInstalledPackage(log, storybook.configDir, name);
    const version =
      framework && readInstalledVersion(log, path.dirname(framework.packageJsonPath), VITE_BUILDER);
    if (version) return version;
  }
  return readInstalledVersion(log, storybook.configDir, VITE_BUILDER);
}

function readProjectJsonFramework(sourceDirectory: string): string | undefined {
  try {
    const projectJson = JSON.parse(
      readFileSync(path.join(sourceDirectory, 'project.json'), 'utf8')
    );
    return projectJson?.framework?.name;
  } catch {
    return undefined;
  }
}
