import { reportToSentry } from '../../../failure';
import { NoTrackedFilesError } from '../../../git';
import GraphQLClient from '../../../io/graphqlClient';
import type { AbsolutePath, HashBasedTurboSnap, Stats } from '../../../types';
import missingStorybookConfig from '../../../ui/messages/warnings/missingStorybookConfig';
import storyFilesNotFound from '../../../ui/messages/warnings/storyFilesNotFound';
import uninstrumentedStories from '../../../ui/messages/warnings/uninstrumentedStories';
import { VersionNotFoundError } from '../../installedPackages';
import { TraceChangedFilesResult } from '../types';
import {
  buildManifest,
  StoryFilesNotFoundError,
  TurboSnapManifest,
  UninstrumentedStoriesError,
  writeManifest,
} from './manifest';
import { ManifestInput } from './manifestInput';
import { MissingStorybookConfigError } from './outOfGraphFiles';
import { BuildUploadHashesResponse, uploadHashes } from './uploadHashes';

/**
 * The level a v2 failure is logged at: `error` when the user asked for TurboSnap, `debug`
 * otherwise, including when TurboSnap is on only by default, so a build that didn't ask shows no v2
 * failure. `logUserError` logs uninstrumented stories at `warn` in place of `error`.
 */
type FailureLogLevel = 'error' | 'debug';

/**
 * The input to build the manifest (see `ManifestInput`), plus what this entry point adds on
 * top: the stats to build it from, where to write it, how to upload it and how loudly to report a
 * failure. `gitRoot` is optional here because that is its type on `ctx.git`; `traceChangedFiles`
 * checks it is set, so callers don't have to.
 */
interface TraceChangedFilesInput extends Omit<ManifestInput, 'gitRoot'> {
  failureLogLevel: FailureLogLevel;
  onlyChanged: boolean;
  graphqlClient: GraphQLClient;
  buildId: string;
  stats: Stats;
  manifestPath: string;
  gitRoot: AbsolutePath | undefined;
}

/**
 * The result of running TurboSnap v2. In addition to the shared trace statuses, v2 can return
 * 'fallback' to tell the caller it can't be trusted to trace this build and v1 should run instead.
 * A fallback carries the Index's decision when it applies TurboSnap 2.0 to the build.
 */
export type TraceChangedFilesV2Result =
  TraceChangedFilesResult | { status: 'fallback'; hashBased?: HashBasedTurboSnap };

/**
 * Builds the TurboSnap 2.0 manifest, writes it to `manifestPath` and uploads its roll-ups to the
 * Index. Always returns `fallback`, leaving TurboSnap 1.0 tracing to the caller; when the Index
 * decided the build by hash, the result carries that decision. Any failure is logged and also falls
 * back.
 *
 * @param input The input to run TurboSnap 2.0; see `ManifestInput` for the manifest's share.
 * @param input.stats The preview stats file, read by the caller because v1 traces the same one.
 * @param input.manifestPath The path to write the manifest file to.
 * @param input.gitRoot The absolute git repository root, as it arrives on `ctx.git`. The gitInfo task
 * always sets it; its absence is reported as a v2 failure.
 * @param input.failureLogLevel The level to log a v2 failure at, required rather than defaulted so a
 * caller cannot pick a level by accident.
 * @param input.onlyChanged Whether TurboSnap is on for this build, by request or by default. The
 * Index stores the hashes either way but only applies TurboSnap when this is true.
 */
export async function traceChangedFiles(
  input: TraceChangedFilesInput
): Promise<TraceChangedFilesV2Result> {
  let manifest: TurboSnapManifest;
  try {
    manifest = await buildManifest(input.stats, {
      ...input,
      gitRoot: requireGitRoot(input.gitRoot),
    });
  } catch (error) {
    if (logUserError(input, error)) {
      return { status: 'fallback' };
    }
    return failed(input, 'Failed to build manifest for TurboSnap 2.0', error);
  }
  input.log.debug('Generated manifest for TurboSnap 2.0');

  // The manifest is written to the Storybook build output so it can be uploaded with other
  // diagnostic files.
  try {
    writeManifest(manifest, input.manifestPath, input.projectFiles);
  } catch (error) {
    return failed(input, 'Failed to write manifest for TurboSnap 2.0', error);
  }
  input.log.debug(`Wrote manifest for TurboSnap 2.0 to ${input.manifestPath}`);

  let response: BuildUploadHashesResponse;
  try {
    response = await uploadHashes(input.graphqlClient, input.buildId, manifest, {
      onlyChanged: input.onlyChanged,
    });
    // The Index refuses in the payload rather than as a GraphQL error, so a refusal resolves instead
    // of throwing. `errors` says whether the upload happened.
    if (response.errors?.length) {
      const messages = response.errors.map((error) => error.message ?? 'unknown error').join('; ');
      throw new Error(`The backend API rejected the hash upload: ${messages}`);
    }
  } catch (error) {
    return failed(input, 'Failed to upload hashes for TurboSnap 2.0', error);
  }

  // Log what the Index decided for this build (its TurboSnap mechanism, status, and hash bail
  // reason), so a CI log can tell whether it ran hash-based TurboSnap and, if not, why.
  input.log.debug(
    `Uploaded hashes for TurboSnap 2.0 to Chromatic: ${JSON.stringify(response.build)}`
  );

  // V1 still runs and sends its result either way; this only tells the caller whether the Index
  // decides this build by hash, so the terminal can report that instead of v1's result.
  return { status: 'fallback', hashBased: toHashBased(response.build) };
}

/**
 * Logs a manifest failure the user has to fix, such as a misconfigured project or a missing install,
 * so it is left to TurboSnap 1.0 instead of being reported as a bug.
 *
 * @returns Whether the error was the user's to fix and was logged.
 */
function logUserError(
  input: Pick<TraceChangedFilesInput, 'log' | 'failureLogLevel'>,
  error: unknown
): boolean {
  if (error instanceof MissingStorybookConfigError) {
    input.log[input.failureLogLevel](missingStorybookConfig(error.configDirectory));
  } else if (error instanceof StoryFilesNotFoundError) {
    input.log[input.failureLogLevel](storyFilesNotFound(error.projectRoot));
  } else if (error instanceof UninstrumentedStoriesError) {
    // TurboSnap 1.0 then traces only the instrumented stories and can skip the others, so this is a
    // warning rather than a quiet fallback. It changes nothing about the build, and its fixed title
    // lets logs be searched for it. Uploaded logs undercount it: a build that bypasses every
    // snapshot or fails before publishing uploads no metadata.
    input.log[input.failureLogLevel === 'error' ? 'warn' : 'debug'](
      uninstrumentedStories(error.storyFiles)
    );
  } else if (error instanceof NoTrackedFilesError || error instanceof VersionNotFoundError) {
    input.log[input.failureLogLevel](
      `${error.message} TurboSnap 2.0 skipped this build. When TurboSnap is enabled, the build uses TurboSnap 1.0, so your current TurboSnap behavior is unaffected.`
    );
  } else {
    return false;
  }
  return true;
}

function toHashBased(build: BuildUploadHashesResponse['build']): HashBasedTurboSnap | undefined {
  if (build?.turboSnapMechanism !== 'HASH_BASED') return undefined;

  const bailed = build.turboSnapStatus === 'BAILED';
  return {
    bailed,
    ...(bailed && build.turboSnapHashBailReason && { bailReason: build.turboSnapHashBailReason }),
  };
}

/**
 * Narrows the repository root the gitInfo task resolved upstream. It is always set by the time
 * TurboSnap runs; the `Context` type just cannot say so.
 *
 * @throws {Error} When the root is missing, which is a bug upstream rather than a user error.
 */
function requireGitRoot(gitRoot: AbsolutePath | undefined): AbsolutePath {
  if (!gitRoot) {
    throw new Error(
      'git.rootPath unexpectedly undefined. Should have been set in the gitInfo task upstream.'
    );
  }
  return gitRoot;
}

function failed(
  input: Pick<TraceChangedFilesInput, 'log' | 'failureLogLevel'>,
  message: string,
  error: unknown
): TraceChangedFilesV2Result {
  input.log[input.failureLogLevel](message, error);
  reportToSentry(error);
  return { status: 'fallback' };
}
