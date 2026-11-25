import semver from 'semver';
import { hasYarn } from 'yarn-or-npm';

import { Context } from '..';
import outdatedPackage from '../ui/messages/warnings/outdatedPackage';
import spawn from './spawn';
import { withTimeout } from './utilities';

/**
 * Check for a newer version of the CLI.
 *
 * @param ctx The context set when executing the CLI.
 *
 * @returns A promise that resolves when we're done checking for new CLI versions.
 */
export default async function checkForUpdates(ctx: Context) {
  if (ctx.options.skipUpdateCheck === true) {
    ctx.log.info(`Skipping update check`);
    return;
  }

  if (!semver.valid(ctx.pkg.version)) {
    ctx.log.warn(`Invalid semver version in package.json: ${ctx.pkg.version}`);
    return;
  }

  let latestVersion: string;
  try {
    const { latest } = await fetchReleases(ctx);
    if (!latest || !semver.valid(latest)) {
      ctx.log.warn(`Invalid dist-tag 'latest' returned from registry; skipping update check`);
      return;
    }
    latestVersion = latest;
  } catch (err) {
    ctx.log.warn(`Could not retrieve package info from registry; skipping update check`);
    ctx.log.warn(err);
    return;
  }

  if (semver.major(ctx.pkg.version) < semver.major(latestVersion)) {
    ctx.log.warn(outdatedPackage(ctx, latestVersion, hasYarn()));
  }
}

/**
 * Looks up the package's releases on the npm registry the package manager is set up with.
 *
 * @param ctx The context's HTTP client, logger, and package name.
 *
 * @returns The `latest` dist-tag as the registry returned it, which may not be a valid version,
 * and when each version was published, as ISO dates by version, if the registry says.
 */
export async function fetchReleases(ctx: Pick<Context, 'http' | 'log' | 'pkg'>) {
  const registryUrl = await spawn(['config', 'get', 'registry']).catch(
    () => 'https://registry.npmjs.org/'
  );
  if (!['https://registry.npmjs.org/', 'https://registry.yarnpkg.com'].includes(registryUrl)) {
    ctx.log.info(`Using custom npm registry: ${registryUrl}`);
  }

  const pkgUrl = new URL(ctx.pkg.name, registryUrl).href;
  const controller = new AbortController();
  const lookup = async () => {
    const result = await ctx.http.fetch(pkgUrl, { signal: controller.signal });
    const { 'dist-tags': distributionTags = {}, time = {} } = (await result.json()) as any;
    return {
      latest: distributionTags.latest as string | undefined,
      published: time as Record<string, string>,
    };
  };
  try {
    // If not fetched and read within 5 seconds, nevermind.
    return await withTimeout(lookup(), 5000);
  } catch (err) {
    // A request still waiting on an unresponsive registry would otherwise keep the process alive
    // until the OS gives up on it, minutes after the command finished.
    controller.abort();
    throw err;
  }
}
