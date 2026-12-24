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

// A skipped build never reaches verify, so query the stats `getRunOutput` reports for the
// CLI/Action output here.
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

    return false;
  });
}

/**
 * Pair each upload target returned by the server with the local file it was requested for.
 */
export function withLocalFiles(
  targets: TargetInfo[],
  files: FileDesc[]
): (FileDesc & TargetInfo)[] {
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

interface UploadBuildOptions {
  onProgress?: (progress: number, total: number) => void;
  onError?: (error: Error, path?: string) => void;
}

/** The upload targets the index returned across every batch of the uploadBuild mutation. */
interface RequestedUploads {
  sentinelUrls: string[];
  // Each batch can return its own signed URL for the zip's sentinel. The index puts the same string
  // in that batch's sentinelUrls.
  zipSentinelUrls: Set<string>;
  targets: (TargetInfo & FileDesc)[];
  zipTarget?: TargetInfo;
}

function turboSnapStatusFor(turboSnap: UploadBuildContext['turboSnap']): TurboSnapStatus {
  if (!turboSnap) return 'UNUSED';
  return turboSnap.bailReason ? 'BAILED' : 'APPLIED';
}

function batchUploadFiles(files: FileDesc[]): FileDesc[][] {
  const batches: FileDesc[][] = [];
  for (let start = 0; start < files.length; start += MAX_FILES_PER_REQUEST) {
    batches.push(files.slice(start, start + MAX_FILES_PER_REQUEST));
  }
  return batches;
}

function logUploadRejectionsAndFail(
  ctx: UploadBuildContext,
  userErrors: UploadBuildMutationResult['uploadBuild']['userErrors']
): never {
  for (const err of userErrors) {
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

async function requestUploadBatch(
  ctx: UploadBuildContext,
  batch: FileDesc[],
  turboSnapStatus: TurboSnapStatus
) {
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
    logUploadRejectionsAndFail(ctx, uploadBuild.userErrors);
  }
  return uploadBuild;
}

async function querySkippedBuildFields(ctx: UploadBuildContext, buildId: string) {
  try {
    const { app } = await ctx.client.runQuery<SkippedBuildQueryResult>(
      SkippedBuildQuery,
      { number: ctx.announcedBuild.number },
      { headers: { Authorization: `Bearer ${ctx.announcedBuild.reportToken}` } }
    );
    return app.build;
  } catch (err) {
    ctx.log.error(`Failed to query fields for skipped build ${buildId}, continuing`, err);
    reportToSentry(err);
    return undefined;
  }
}

// The index service may decide this build can be skipped (e.g. TurboSnap determined no story
// files were affected). In that case, we don't need to upload anything and can skip the remainder
// of the build tasks.
async function finishSkippedBuild(
  ctx: UploadBuildContext,
  build: NonNullable<UploadBuildMutationResult['uploadBuild']['build']>,
  sentinelUrls: string[]
): Promise<UploadBuildResult> {
  ctx.log.debug(`Build ${build.id} skipped via TurboSnap, not uploading build files`);

  // Ensure we're preparing the skipped build so all build stats carry over from its ancestor.
  await ctx.client
    .runQuery(
      PrepareSkippedBuildMutation,
      {
        buildId: build.id,
        runtimeSpecs: [], // Required by the API contract but we won't have any runtime specs
        skipped: true,
      },
      { retries: 3 }
    )
    .catch((err) => {
      ctx.log.error(`Failed to prepare skipped build ${build.id}, continuing`, err);
      reportToSentry(err);
    });

  const skippedBuild = await querySkippedBuildFields(ctx, build.id);

  return {
    sentinelUrls,
    uploadedBytes: 0,
    uploadedFiles: 0,
    skippedByTurboSnap: true,
    // In this case, we should only have a single ancestor build.
    ancestorBuild: build.ancestorBuilds?.[0],
    skippedBuild,
  };
}

/**
 * Run the uploadBuild mutation for every batch of files and collect the targets it returns.
 *
 * @returns The collected targets, or the result of a build the index skipped.
 */
async function requestUploads(
  ctx: UploadBuildContext,
  files: FileDesc[]
): Promise<RequestedUploads | UploadBuildResult> {
  const turboSnapStatus = turboSnapStatusFor(ctx.turboSnap);
  const requested: RequestedUploads = { sentinelUrls: [], zipSentinelUrls: new Set(), targets: [] };

  // The uploadBuild mutation has to run in batches to avoid hitting request/response payload limits
  // or running out of memory. These run sequentially to avoid too many concurrent requests.
  // The uploading itself still happens without batching, since it has its own concurrency limiter.
  const batches = batchUploadFiles(files);
  for (const [index, batch] of batches.entries()) {
    ctx.log.debug(`Running uploadBuild batch ${index + 1} / ${batches.length}`);

    const { info, build } = await requestUploadBatch(ctx, batch, turboSnapStatus);
    if (build?.status === 'SKIPPED') {
      return finishSkippedBuild(ctx, build, requested.sentinelUrls);
    }

    requested.sentinelUrls.push(...(info?.sentinelUrls || []));
    requested.targets.push(...withLocalFiles(info?.targets || [], batch));

    // Use the last received zipTarget, as it will have the largest allowed size.
    // If all files in the batch are copied rather than uploaded, we won't receive a zipTarget.
    if (info?.zipTarget) {
      requested.zipTarget = info.zipTarget;
      requested.zipSentinelUrls.add(info.zipTarget.sentinelUrl);
    }
  }

  return requested;
}

/** @returns The size of the uploaded zip. */
async function uploadTargetsAsZip(
  ctx: UploadBuildContext,
  { targets, zipTarget }: RequestedUploads & { zipTarget: TargetInfo },
  totalBytes: number,
  options: UploadBuildOptions
) {
  const { path, size } = await makeZipFile(ctx, targets);
  const compressionRate = totalBytes && (totalBytes - size) / totalBytes;
  ctx.log.debug(`Compression reduced upload size by ${Math.round(compressionRate * 100)}%`);

  const target = { ...zipTarget, contentLength: size, localPath: path };
  await uploadZip(ctx, target, (progress) => options.onProgress?.(progress, size));
  return size;
}

/** @returns Whether every file uploaded. A failure goes to `options.onError`. */
async function uploadTargetsOneByOne(
  ctx: UploadBuildContext,
  targets: RequestedUploads['targets'],
  totalBytes: number,
  options: UploadBuildOptions
) {
  try {
    await uploadFiles(ctx, targets, (progress) => options.onProgress?.(progress, totalBytes));
    return true;
  } catch (err) {
    const target = targets.find((target) => target.localPath === err.message);
    if (target) {
      ctx.log.error(uploadFailed({ target, cause: err.cause }, ctx.log.getLevel() === 'debug'));
    }
    options.onError?.(err, target?.localPath);
    return false;
  }
}

async function uploadTargets(
  ctx: UploadBuildContext,
  requested: RequestedUploads,
  options: UploadBuildOptions
): Promise<UploadBuildResult> {
  const { targets, zipTarget, zipSentinelUrls } = requested;
  let { sentinelUrls } = requested;
  // Uploading zero-length files is valid, so this might add up to 0.
  const totalBytes = targets.reduce((sum, { contentLength }) => sum + contentLength, 0);

  if (zipTarget) {
    try {
      const size = await uploadTargetsAsZip(ctx, { ...requested, zipTarget }, totalBytes, options);
      return { sentinelUrls, uploadedBytes: size, uploadedFiles: targets.length };
    } catch (err) {
      ctx.log.debug({ err }, 'Error uploading zip, falling back to uploading individual files');
      // The files are uploaded one by one instead, so the zip's sentinel isn't needed.
      sentinelUrls = sentinelUrls.filter((url) => !zipSentinelUrls.has(url));
    }
  }

  const uploaded = await uploadTargetsOneByOne(ctx, targets, totalBytes, options);
  return uploaded
    ? { sentinelUrls, uploadedBytes: totalBytes, uploadedFiles: targets.length }
    : { sentinelUrls, uploadedBytes: 0, uploadedFiles: 0 };
}

export async function uploadBuild(
  ctx: UploadBuildContext,
  files: FileDesc[],
  options: UploadBuildOptions = {}
): Promise<UploadBuildResult> {
  const browsers = ctx.announcedBuild?.browsers || [];
  const filteredFiles = ctx.isReactNativeApp ? filterBundleFilesByBrowser(files, browsers) : files;

  const requested = await requestUploads(ctx, filteredFiles);
  if (!('targets' in requested)) return requested;

  if (requested.targets.length === 0) {
    ctx.log.debug('No new files to upload, continuing');
    return { sentinelUrls: requested.sentinelUrls, uploadedBytes: 0, uploadedFiles: 0 };
  }

  return uploadTargets(ctx, requested, options);
}
