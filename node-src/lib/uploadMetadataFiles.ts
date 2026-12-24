import { copyFileSync, stat, writeFileSync } from 'fs';
import path from 'path';
import { dir, DirectoryResult, withFile } from 'tmp-promise';

import { reportToSentry } from '../failure';
import { HTTPClientError } from '../io/httpClient';
import { MAIN_CONFIG_PATTERN, PREVIEW_CONFIG_PATTERN } from '../storybook';
import { Context, FileDesc, TargetInfo } from '../types';
import metadataHtml from '../ui/html/metadata.html';
import uploadingMetadata from '../ui/messages/info/uploadingMetadata';
import { findStorybookConfigFile } from './getStorybookMetadata';
import { trimStatsFile } from './turbosnap/stats/trimStatsFile';
import { getManifestPath } from './turbosnap/v2/manifest';
import { withLocalFiles } from './upload';
import { uploadFiles } from './uploadFiles';

const UploadMetadataMutation = `
  mutation UploadMetadataMutation($buildId: ObjID!, $files: [FileUploadInput!]!) {
    uploadMetadata(buildId: $buildId, files: $files) {
      info {
        targets {
          contentType
          fileKey
          filePath
          formAction
          formFields
        }
      }
      userErrors {
        ... on UserError {
          message
        }
      }
    }
  }
`;

interface UploadMetadataMutationResult {
  uploadMetadata: {
    info?: {
      targets: TargetInfo[];
    };
    userErrors: {
      message: string;
    }[];
  };
}

/**
 * Upload metadata files to Chromatic for debugging issues with Chromatic support.
 *
 * @returns The files that failed to upload, each with its error. One failure doesn't stop the rest.
 */
async function uploadMetadata(ctx: Context, files: FileDesc[]) {
  const { uploadMetadata } = await ctx.client.runQuery<UploadMetadataMutationResult>(
    UploadMetadataMutation,
    {
      buildId: ctx.announcedBuild.id,
      files: files.map(({ contentHash, contentLength, targetPath }) => ({
        contentHash,
        contentLength,
        filePath: targetPath,
      })),
    }
  );

  const targets = withLocalFiles(uploadMetadata.info?.targets ?? [], files);
  // Upload each file on its own, so one failure doesn't hide the others.
  const results = await Promise.allSettled(targets.map((target) => uploadFiles(ctx, [target])));

  if (uploadMetadata.userErrors.length > 0) {
    uploadMetadata.userErrors.map((err) => ctx.log.warn(err.message));
  }

  return results.flatMap((result, index) =>
    result.status === 'rejected' ? [{ target: targets[index], error: result.reason }] : []
  );
}

const MANIFEST_TARGET_PATH = '.chromatic/turbosnap-manifest.json';

const fileSize = (path: string): Promise<number> =>
  new Promise((resolve) => stat(path, (err, stats) => resolve(err ? 0 : stats.size)));

/**
 * Names how an upload failed without the file path or URL, so repeats group together.
 *
 * @param error The error `uploadFiles` rejected with, which holds the fetch error as its cause.
 *
 * @returns The HTTP status, the error code (such as `ECONNRESET`), or the error's name.
 */
function uploadErrorKind(error: unknown): string {
  const cause = error instanceof Error && error.cause !== undefined ? error.cause : error;
  if (cause instanceof HTTPClientError) return `HTTP ${cause.response.status}`;
  const { code, name } = (cause ?? {}) as { code?: unknown; name?: unknown };
  return [code, name].find((value) => typeof value === 'string') ?? 'unknown';
}

/**
 * Upload metadata files to Chromatic for debugging issues with Chromatic support.
 *
 * @param ctx The context set when executing the CLI.
 *
 * @returns A promise that resolves when all metadata files are uploaded.
 */
export async function uploadMetadataFiles(ctx: Context) {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- Context types announcedBuild as set, but a runAll() caller's build reaches here when the run stopped before announcing one
  if (!ctx.announcedBuild) {
    ctx.log.warn('No build announced, skipping metadata upload.');
    return;
  }

  let snapshotDirectory: DirectoryResult | undefined;
  try {
    snapshotDirectory = await dir({ unsafeCleanup: true });
    const snapshotPath = snapshotDirectory.path;
    return await withPausedLog(ctx, async () => {
      const metadataFiles = [
        ctx.options.logFile && snapshotLogFile(ctx, ctx.options.logFile, snapshotPath),
        ctx.options.diagnosticsFile,
        ctx.options.storybookLogFile,
        ctx.sourceDir && getManifestPath(ctx.sourceDir),
        await findStorybookConfigFile(ctx.options.storybookConfigDir, MAIN_CONFIG_PATTERN).catch(
          () => undefined
        ),
        await findStorybookConfigFile(ctx.options.storybookConfigDir, PREVIEW_CONFIG_PATTERN).catch(
          () => undefined
        ),
        ctx.fileInfo?.statsPath &&
          (await trimStatsFile(ctx.fileInfo.statsPath).catch((err) => {
            ctx.log.debug(`Failed to trim stats file: ${err}`);
            return undefined;
          })),
      ].filter((m): m is string => !!m);

      const unfilteredFiles = await Promise.all(
        metadataFiles.map(async (localPath) => {
          const contentLength = await fileSize(localPath);
          const targetPath = `.chromatic/${path.basename(localPath)}`;
          return contentLength && { contentLength, localPath, targetPath };
        })
      );
      // Declare one file per target path, keeping the first, or the index could sign the upload
      // for one file's size and receive the other file.
      const filesByTargetPath = new Map<string, FileDesc>();
      for (const file of unfilteredFiles) {
        if (file && !filesByTargetPath.has(file.targetPath)) {
          filesByTargetPath.set(file.targetPath, file);
        }
      }
      const files = [...filesByTargetPath.values()].sort((a, b) =>
        a.targetPath.localeCompare(b.targetPath, 'en', { numeric: true })
      );

      if (files.length === 0) {
        ctx.log.warn('No metadata files found, skipping metadata upload.');
        return;
      }

      await withFile(async ({ path }) => {
        const html = metadataHtml(ctx, files);
        writeFileSync(path, html);
        files.push({
          contentLength: Buffer.byteLength(html),
          localPath: path,
          targetPath: '.chromatic/index.html',
        });

        const directoryUrl = `${ctx.build.storybookUrl}.chromatic/`;
        ctx.log.info(uploadingMetadata(directoryUrl, files));

        const failures = await uploadMetadata(ctx, files);
        for (const { target, error } of failures) {
          ctx.log.debug(`Failed to upload metadata file ${target.targetPath}`, error);
          reportToSentry(error, {
            // The index will read the manifest from S3, so keep its failures in one issue per kind.
            ...(target.targetPath === MANIFEST_TARGET_PATH && {
              fingerprint: ['turbosnap-manifest-upload', uploadErrorKind(error)],
            }),
          });
        }
      });
    });
  } catch (err) {
    // Log the error but don't rethrow to fail upwards. This step is a best-effort stage and
    // shouldn't impact the build pipeline.
    ctx.log.debug('Failed to upload metadata files to Chromatic', err);
    reportToSentry(err);
  } finally {
    await snapshotDirectory
      ?.cleanup()
      .catch((err) => ctx.log.debug('Failed to remove the metadata log copy', err));
  }
}

/**
 * Copies the log file so the upload reads exactly the bytes that were sized. Pausing the log holds
 * back new lines, but a write already handed to the file system can still land after the size is
 * read, and S3 rejects a file larger than the size it was promised.
 *
 * @param ctx The context set when executing the CLI.
 * @param logFile The log file to copy.
 * @param directory The directory to copy it into, under the same name.
 *
 * @returns The copy's path, or undefined when the log can't be copied.
 */
function snapshotLogFile(ctx: Context, logFile: string, directory: string) {
  const snapshot = path.join(directory, path.basename(logFile));
  try {
    copyFileSync(logFile, snapshot);
    return snapshot;
  } catch (err) {
    ctx.log.debug(`Failed to copy ${logFile} for the metadata upload`, err);
    // A missing log has nothing to upload. Any other failure leaves the log out of `.chromatic/`,
    // so report it rather than let the log disappear without a trace.
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') reportToSentry(err);
    return undefined;
  }
}

/**
 * Pauses the log file stream during a callback execution, ensuring it's always resumed.
 * This holds back new log lines while the metadata files are sized and uploaded. It can't stop a
 * write already in progress, so the log itself is uploaded from a copy (see `snapshotLogFile`).
 *
 * @param ctx The context set when executing the CLI.
 * @param callback The async function to execute while the log is paused.
 *
 * @returns A promise that resolves with the callback's return value.
 */
async function withPausedLog<T>(ctx: Context, callback: () => Promise<T>): Promise<T> {
  ctx.log.pause();

  try {
    return await callback();
  } finally {
    ctx.log.resume();
  }
}
