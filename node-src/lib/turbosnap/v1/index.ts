import { ChangedPackageFilesBailReason, Stats, TurboSnap } from '../../../types';
import bailE2EPackage from '../../../ui/messages/warnings/bailE2EPackage';
import bailFile from '../../../ui/messages/warnings/bailFile';
import { checkStorybookBaseDirectory } from '../../checkStorybookBaseDirectory';
import { getE2EPackage } from '../e2ePackage';
import { TraceChangedFilesResult, TurboSnapV1Input } from '../types';
import { captureBailException } from './captureBailException';
import { classifyChangedPackageFilesDetail } from './classifyBailDetail';
import { classifyTagsFromError } from './classifyBailRootCause';
import { LockFileUnresolvedError } from './errors';
import { findChangedDependencies } from './findChangedDependencies';
import { findChangedPackageFiles } from './findChangedPackageFiles';
import { getDependentStoryFiles } from './getDependentStoryFiles';
import { isPreviewConfigInStats } from './previewConfigInStats';

/**
 * Determines which story files are affected by the changed git files, bailing out of TurboSnap
 * when necessary.
 *
 * @param ctx The context set when executing the CLI.
 * @param stats The parsed Stats Graph, read once by the dispatcher for both generations.
 * @param statsPath The path the Stats Graph was read from, used in v1 trace reporting.
 *
 * @returns The trace result: skipped, bailed, or traced with the affected story files.
 */
// eslint-disable-next-line complexity,max-statements
export async function traceChangedFiles(
  ctx: TurboSnapV1Input,
  stats: Stats,
  statsPath: string
): Promise<TraceChangedFilesResult> {
  const { changedFiles = [], packageMetadataChanges } = ctx.git;
  // Reported on every run, bailed or not, so the index can tell how often a stats file misses the
  // preview config.
  const previewConfigInStats = await isPreviewConfigInStats(ctx, stats);

  // Only set when lockfile analysis ran and succeeded; an empty array means "no changes found".
  let changedDependencyNames: string[] | undefined;
  let pendingError: unknown;
  let pendingPatch: Partial<ChangedPackageFilesBailReason> | undefined;
  if (packageMetadataChanges?.length) {
    changedDependencyNames = await findChangedDependencies(ctx, stats).catch((err) => {
      pendingError = err;
      pendingPatch = classifyChangedPackageFilesDetail(err);

      const { name, message, stack, code } = err;
      ctx.log.debug({ name, message, stack, code });
      return undefined;
    });
    if (changedDependencyNames) {
      if (!ctx.options.interactive) {
        const list =
          changedDependencyNames.length > 0
            ? `:\n${changedDependencyNames.map((f) => `  ${f}`).join('\n')}`
            : '';
        ctx.log.info(`Found ${changedDependencyNames.length} changed dependencies${list}`);
      }

      // The E2E package ships the Storybook that renders every snapshot, but the stats only hold
      // the tests and what they import, so tracing would find no test affected by an upgrade.
      const e2ePackage = getE2EPackage(ctx.options);
      if (e2ePackage && changedDependencyNames.includes(e2ePackage)) {
        const turboSnap: TurboSnap = {
          ...ctx.turboSnap,
          bailReason: {
            changedPackageFiles: [
              ...new Set(packageMetadataChanges.flatMap(({ changedFiles }) => changedFiles)),
            ],
          },
          previewConfigInStats,
        };
        ctx.log.warn(bailE2EPackage({ packageName: e2ePackage }));
        return { status: 'bailed', turboSnap };
      }
    } else if (pendingError instanceof LockFileUnresolvedError) {
      // The package.json fallback can't see an upgrade that only changes the lockfile, and this
      // is a known parser limit rather than a bug to report.
      const turboSnap: TurboSnap = {
        ...ctx.turboSnap,
        bailReason: { changedPackageFiles: [pendingError.lockfilePath] },
        previewConfigInStats,
      };
      ctx.log.warn(bailFile({ turboSnap }));
      return { status: 'bailed', turboSnap };
    } else {
      ctx.log.warn(`Could not retrieve dependency changes from lockfiles; checking package.json`);

      const changedPackageFiles = await findChangedPackageFiles(ctx, packageMetadataChanges);
      if (changedPackageFiles.length > 0) {
        // Capture original error from findChangedDependencies at the actual bail site. There could
        // be times when findChangedDependencies fails but our fallback works. In those cases, we
        // don't want to capture an error since we were able to recover and didn't bail.
        if (pendingPatch && pendingError) {
          pendingPatch.sentryEventId = captureBailException(pendingError, {
            bailSubreason: pendingPatch.bailSubreason,
            bailPath: 'findChangedDependencies',
            additionalTags: await classifyTagsFromError(ctx, pendingError),
            byDefault: ctx.turboSnap?.byDefault,
          });
        }

        const turboSnap: TurboSnap = {
          ...ctx.turboSnap,
          bailReason: { changedPackageFiles, ...pendingPatch },
          previewConfigInStats,
        };
        ctx.log.warn(bailFile({ turboSnap }));
        return { status: 'bailed', turboSnap };
      }
    }
  }

  await checkStorybookBaseDirectory(ctx, stats);

  const result = await getDependentStoryFiles(
    ctx,
    stats,
    statsPath,
    changedFiles,
    changedDependencyNames || []
  );

  const turboSnap = { ...result.turboSnap, previewConfigInStats };
  if (result.status === 'bailed') {
    return { ...result, turboSnap };
  }

  return { ...result, turboSnap, changedDependencyNames };
}

export { getDependentStoryFiles } from './getDependentStoryFiles';
