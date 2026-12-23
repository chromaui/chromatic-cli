import { reportToSentry, userFailure } from '../failure';
import { Context, FileDesc, TargetInfo, TurboSnapStatus } from '../types';
import { maxFileCountExceeded } from '../ui/messages/errors/maxFileCountExceeded';
import { maxFileSizeExceeded } from '../ui/messages/errors/maxFileSizeExceeded';
import { uploadFailed } from '../ui/messages/errors/uploadFailed';
import makeZipFile from './compress';
import { uploadFiles } from './uploadFiles';
import { uploadZip } from './uploadZip';

// This limit is imposed by the uploadBuild mutation
const MAX_FILES_PER_REQUEST = 1000;

const UploadBuildMutation = `
  mutation UploadBuildMutation(
    $buildId: ObjID!
    $files: [FileUploadInput!]!
    $zip: Boolean
    $onlyStoryFiles: [String!]
    $turboSnapStatus: TurboSnapStatus
  ) {
    uploadBuild(
      buildId: $buildId
      files: $files
      zip: $zip
      onlyStoryFiles: $onlyStoryFiles
      turboSnapStatus: $turboSnapStatus
    ) {
      info {
        sentinelUrls
        targets {
          contentType
          fileKey
          filePath
          formAction
          formFields
        }
        zipTarget {
          contentType
          fileKey
          filePath
          formAction
          formFields
          sentinelUrl
        }
      }
      build {
        id
        status
        ancestorBuilds {
          status
          webUrl
          snapshotCount
        }
      }
      userErrors {
        __typename
        ... on UserError {
          message
        }
        ... on MaxFileCountExceededError {
          maxFileCount
          fileCount
        }
        ... on MaxFileSizeExceededError {
          maxFileSize
          filePaths
        }
      }
    }
  }
`;

const PrepareSkippedBuildMutation = `
mutation PrepareBuild(
  $buildId: ObjID!
  $runtimeSpecs: [RuntimeSpecInput!]!
  $skipped: Boolean
) {
  prepareBuild(id: $buildId, runtimeSpecs: $runtimeSpecs, skipped: $skipped)
}
`;

// If the build is skipped, we need to pull some of the build stats separately so we can return them
// to the CLI/Action output. These line up with the fields in the return shape of `run()` in
// node-src/index.ts.
const SkippedBuildQuery = `
  query SkippedBuildQuery($number: Int!) {
    app {
      build(number: $number) {
        specCount
        componentCount
        testCount
        changeCount
        errorCount: testCount(statuses: [BROKEN])
        actualTestCount: testCount(statuses: [IN_PROGRESS])
        interactionTestFailuresCount
        actualCaptureCount
        inheritedCaptureCount
      }
    }
  }
`;

type SkippedBuildFields = Partial<
  Pick<
    NonNullable<Context['build']>,
    | 'specCount'
    | 'componentCount'
    | 'testCount'
    | 'changeCount'
    | 'errorCount'
    | 'actualTestCount'
    | 'interactionTestFailuresCount'
    | 'actualCaptureCount'
    | 'inheritedCaptureCount'
  >
>;

interface SkippedBuildQueryResult {
  app: {
    build: SkippedBuildFields;
  };
}

interface UploadBuildMutationResult {
  uploadBuild: {
    info?: {
      sentinelUrls: string[];
      targets: TargetInfo[];
      zipTarget?: TargetInfo & { sentinelUrl: string };
    };
    build?: {
      id: string;
      status: string;
      ancestorBuilds?: {
        status: string;
        webUrl: string;
        snapshotCount: number;
      }[];
    };
    userErrors: (
      | {
          __typename: 'UserError';
          message: string;
        }
      | {
          __typename: 'MaxFileCountExceededError';
          message: string;
          maxFileCount: number;
          fileCount: number;
        }
      | {
          __typename: 'MaxFileSizeExceededError';
          message: string;
          maxFileSize: number;
          filePaths: string[];
        }
    )[];
  };
}

/**
 * Filter bundle files based on browser requirements for React Native builds.
 * Always upload manifest.json.
 * Only includes storybook.apk if 'android' is in the browser list.
 * Only includes storybook.app if 'ios' is in the browser list.
 *
 * @param files The list of files to filter.
 * @param browsers The list of target browsers.
 *
 * @returns Filtered list of files to upload.
 */
function filterBundleFilesByBrowser(files: FileDesc[], browsers: string[] = []): FileDesc[] {
  const hasAndroid = browsers.includes('android');
  const hasIOS = browsers.includes('ios');

  return files.filter((file) => {
    if (file.targetPath === 'manifest.json') {
      return true;
    }

    if (hasAndroid && file.targetPath === 'storybook.apk') {
      return true;
    }

    if (hasIOS && file.targetPath.startsWith('storybook.app')) {
      return true;
    }

    // Skip anything that isn't what we need
    return false;
  });
}

/**
 * Pair each upload target returned by the server with the local file it was requested for.
 *
 * @param targets The upload targets returned by the server.
 * @param files The files whose paths were sent to the server.
 *
 * @returns Each target merged with its matching file.
 */
function withLocalFiles(targets: TargetInfo[], files: FileDesc[]): (FileDesc & TargetInfo)[] {
  // Metadata files can share a target path; reverse so the first file wins, as `find` did.
  const filesByTargetPath = new Map(files.toReversed().map((file) => [file.targetPath, file]));
  return targets.map(
    (target) => ({ ...filesByTargetPath.get(target.filePath), ...target }) as FileDesc & TargetInfo
  );
}

export interface UploadBuildResult {
  sentinelUrls: string[];
  uploadedBytes: number;
  uploadedFiles: number;
  skippedByTurboSnap?: boolean;
  ancestorBuild?: {
    status: string;
    webUrl: string;
    snapshotCount: number;
  };
  skippedBuild?: SkippedBuildFields;
}

/** What `uploadBuild` reads: the announced build, the TurboSnap result it sends, and clients. */
export interface UploadBuildContext extends Pick<
  Context,
  | 'log'
  | 'client'
  | 'http'
  | 'env'
  | 'options'
  | 'isReactNativeApp'
  | 'turboSnap'
  | 'onlyStoryFiles'
> {
  announcedBuild: Pick<Context['announcedBuild'], 'id' | 'number' | 'reportToken' | 'browsers'>;
}

/**
 * Upload build files to Chromatic.
 *
 * @param ctx The announced build, the TurboSnap result it sends, and the clients to upload with.
 * @param files The list of files to upload.
 * @param options A collection of callbacks for each stage of the upload.
 * @param options.onProgress A callback to track progress of the upload.
 * @param options.onError A callback for when uploading the files fails.
 *
 * @returns The upload tallies.
 */
// TODO: refactor this function
// eslint-disable-next-line complexity, max-statements
export async function uploadBuild(
  ctx: UploadBuildContext,
  files: FileDesc[],
  options: {
    onProgress?: (progress: number, total: number) => void;
    onError?: (error: Error, path?: string) => void;
  } = {}
): Promise<UploadBuildResult> {
  let sentinelUrls: string[] = [];
  // Each batch can return its own signed URL for the zip's sentinel. The index puts the same string
  // in that batch's sentinelUrls.
  const zipSentinelUrls = new Set<string>();
  let uploadedBytes = 0;
  let uploadedFiles = 0;

  let turboSnapStatus: TurboSnapStatus = 'UNUSED';
  if (ctx.turboSnap) {
    turboSnapStatus = ctx.turboSnap.bailReason ? 'BAILED' : 'APPLIED';
  }

  const targets: (TargetInfo & FileDesc)[] = [];
  let zipTarget: TargetInfo | undefined;

  // Filter files based on browser requirements
  const browsers = ctx.announcedBuild?.browsers || [];
  const filteredFiles = ctx.isReactNativeApp ? filterBundleFilesByBrowser(files, browsers) : files;

  const batches: FileDesc[][] = [];
  for (const [fileIndex, file] of filteredFiles.entries()) {
    const batchIndex = Math.floor(fileIndex / MAX_FILES_PER_REQUEST);
    if (!batches[batchIndex]) {
      batches[batchIndex] = [];
    }
    batches[batchIndex].push(file);
  }

  // The uploadBuild mutation has to run in batches to avoid hitting request/response payload limits
  // or running out of memory. These run sequentially to avoid too many concurrent requests.
  // The uploading itself still happens without batching, since it has its own concurrency limiter.
  for (const [index, batch] of batches.entries()) {
    ctx.log.debug(`Running uploadBuild batch ${index + 1} / ${batches.length}`);

    const { uploadBuild } = await ctx.client.runQuery<UploadBuildMutationResult>(
      UploadBuildMutation,
      {
        buildId: ctx.announcedBuild.id,
        files: batch.map(({ contentHash, contentLength, targetPath }) => ({
          contentHash,
          contentLength,
          filePath: targetPath,
        })),
        zip: ctx.options.zip,
        onlyStoryFiles: ctx.onlyStoryFiles,
        turboSnapStatus,
      }
    );

    if (uploadBuild.userErrors.length > 0) {
      for (const err of uploadBuild.userErrors) {
        if (err.__typename === 'MaxFileCountExceededError') {
          ctx.log.error(maxFileCountExceeded(err));
        } else if (err.__typename === 'MaxFileSizeExceededError') {
          ctx.log.error(maxFileSizeExceeded(err));
        } else {
          ctx.log.error(err.message);
        }
      }
      // The messages above explain the rejection, so this skips the fatal error block.
      throw userFailure('UNKNOWN_ERROR', 'Upload rejected due to user error');
    }

    // The index service may decide this build can be skipped (e.g. TurboSnap determined no story
    // files were affected). In that case, we don't need to upload anything and can skip the
    // remainder of the build tasks.
    if (uploadBuild.build?.status === 'SKIPPED') {
      ctx.log.debug(
        `Build ${uploadBuild.build.id} skipped via TurboSnap, not uploading build files`
      );

      // Ensure we're preparing the skipped build so all build stats carry over from its ancestor.
      await ctx.client
        .runQuery(
          PrepareSkippedBuildMutation,
          {
            buildId: uploadBuild.build.id,
            runtimeSpecs: [], // Required by the API contract but we won't have any runtime specs
            skipped: true,
          },
          { retries: 3 }
        )
        .catch((err) => {
          ctx.log.error(
            `Failed to prepare skipped build ${uploadBuild.build?.id}, continuing`,
            err
          );
          reportToSentry(err);
        });

      // Query the skipped build for some stats that we'll return to the CLI/Action output.
      let skippedBuild: SkippedBuildFields | undefined;
      try {
        const { app } = await ctx.client.runQuery<SkippedBuildQueryResult>(
          SkippedBuildQuery,
          { number: ctx.announcedBuild.number },
          { headers: { Authorization: `Bearer ${ctx.announcedBuild.reportToken}` } }
        );
        skippedBuild = app.build;
      } catch (err) {
        ctx.log.error(
          `Failed to query fields for skipped build ${uploadBuild.build?.id}, continuing`,
          err
        );
        reportToSentry(err);
      }

      return {
        sentinelUrls,
        uploadedBytes,
        uploadedFiles,
        skippedByTurboSnap: true,
        // In this case, we should only have a single ancestor build.
        ancestorBuild: uploadBuild.build.ancestorBuilds?.[0],
        skippedBuild,
      };
    }

    sentinelUrls.push(...(uploadBuild.info?.sentinelUrls || []));
    targets.push(...withLocalFiles(uploadBuild.info?.targets || [], batch));

    // Use the last received zipTarget, as it will have the largest allowed size.
    // If all files in the batch are copied rather than uploaded, we won't receive a zipTarget.
    if (uploadBuild.info?.zipTarget) {
      zipTarget = uploadBuild.info.zipTarget;
      zipSentinelUrls.add(uploadBuild.info.zipTarget.sentinelUrl);
    }
  }

  if (targets.length === 0) {
    ctx.log.debug('No new files to upload, continuing');
    return { sentinelUrls, uploadedBytes, uploadedFiles };
  }

  // Uploading zero-length files is valid, so this might add up to 0.
  const totalBytes = targets.reduce((sum, { contentLength }) => sum + contentLength, 0);

  if (zipTarget) {
    try {
      const { path, size } = await makeZipFile(ctx, targets);
      const compressionRate = totalBytes && (totalBytes - size) / totalBytes;
      ctx.log.debug(`Compression reduced upload size by ${Math.round(compressionRate * 100)}%`);

      const target = { ...zipTarget, contentLength: size, localPath: path };
      await uploadZip(ctx, target, (progress) => options.onProgress?.(progress, size));
      uploadedBytes += size;
      uploadedFiles += targets.length;
      return { sentinelUrls, uploadedBytes, uploadedFiles };
    } catch (err) {
      ctx.log.debug({ err }, 'Error uploading zip, falling back to uploading individual files');
      // The files are uploaded one by one instead, so the zip's sentinel isn't needed.
      sentinelUrls = sentinelUrls.filter((url) => !zipSentinelUrls.has(url));
    }
  }

  try {
    await uploadFiles(ctx, targets, (progress) => options.onProgress?.(progress, totalBytes));
    uploadedBytes += totalBytes;
    uploadedFiles += targets.length;
  } catch (err) {
    const target = targets.find((target) => target.localPath === err.message);
    if (target) {
      ctx.log.error(uploadFailed({ target, cause: err.cause }, ctx.log.getLevel() === 'debug'));
    }
    options.onError?.(err, target?.localPath);
  }

  return { sentinelUrls, uploadedBytes, uploadedFiles };
}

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
 * @param ctx The context set when executing the CLI.
 * @param files The list of metadata files to upload.
 *
 * @returns The files that failed to upload, each with its error. One failure doesn't stop the rest.
 */
export async function uploadMetadata(ctx: Context, files: FileDesc[]) {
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
