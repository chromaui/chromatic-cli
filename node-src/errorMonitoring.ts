import * as Sentry from '@sentry/node';
import { ExecaError, parseCommandString } from 'execa';
import stripAnsi from 'strip-ansi';

import { GitError } from './git';
import { getRedactedSecrets } from './lib/log';
import { isNotOurBug, markNotOurBug, TaskFailure } from './lib/setExitCode';
import { scrubSecrets } from './lib/utilities';

/**
 * Credentials with a known prefix from GitHub, npm, or Chromatic. Users put them where the CLI can't
 * know they are secret, such as a build command or an environment variable that ends up in an error
 * message, so Sentry gets them redacted by their shape. This is a heuristic: the minimum length
 * (12 characters after the prefix, 20 for `github_pat_`) keeps names such as `npm_config_registry`
 * intact, but a long name such as `npm_configurationfile` is redacted too. There is no word
 * boundary before the prefix, so a token that ANSI codes run into, as in `\x1b[1mghp_…`, is still
 * found.
 */
const TOKEN_PATTERN = /(?:gh[opsur]|npm|chpt?)_[A-Za-z0-9]{12,}|github_pat_\w{20,}/g;

const stackFrames = (event: Pick<Sentry.ErrorEvent, 'exception'>) =>
  (event.exception?.values ?? []).flatMap((exception) => exception.stacktrace?.frames ?? []);

/**
 * Redact token-shaped strings everywhere in an event except stack frame `filename` and `abs_path`,
 * the fingerprint, `release`, and `dist`, so a file or name that only looks like a token doesn't
 * split grouping or break source-map lookup. Sentry's own `**` scrubbing selector leaves these
 * fields alone too, along with many others this still covers, such as exception values and tags
 * (see "Wildcards" in https://docs.sentry.io/security-legal-pii/scrubbing/advanced-datascrubbing/).
 * The CLI only reports stack traces under `exception`, so frames elsewhere are not exempt.
 *
 * @param event The event to redact, without `sdkProcessingMetadata`.
 *
 * @returns A copy of the event with token-shaped strings replaced.
 */
function redactTokens<T extends Omit<Sentry.ErrorEvent, 'sdkProcessingMetadata'>>(event: T): T {
  const { fingerprint, release, dist, ...rest } = event;
  const redacted = scrubSecrets(rest, [TOKEN_PATTERN]);
  // scrubSecrets keeps the event's shape, so the frames line up one to one.
  const originals = stackFrames(event);
  for (const [index, frame] of stackFrames(redacted).entries()) {
    Object.assign(frame, {
      filename: originals[index].filename,
      abs_path: originals[index].abs_path,
    });
  }
  return { ...redacted, fingerprint, release, dist } as T;
}

/**
 * Whether a child process looks stopped from outside the CLI, such as by a cancelled CI job, a job
 * timeout, or Ctrl+C: it died of SIGTERM or SIGINT, or exited 143 or 130, as a shell reports those.
 * When the CLI gets one of these signals and has no handler of its own for it, execa's exit
 * cleanup passes SIGTERM on to every child it runs. The CLI usually dies of the signal before it
 * can report anything, but as PID 1 in a container the kernel ignores the signal for it, so it
 * keeps running and reports each child's failure. A command that exits 143 or 130 by choice
 * matches too.
 *
 * @param error The captured exception, or an error in its `cause` chain, which for a failed
 * command is execa's error.
 *
 * @returns true when the error matches the cancellation filter.
 */
function stoppedFromOutside(error: unknown): boolean {
  if (error instanceof Error && !(error instanceof ExecaError)) {
    return stoppedFromOutside(error.cause);
  }
  if (!(error instanceof ExecaError)) return false;
  // execa sends SIGTERM itself on a `timeout`, a `cancelSignal`, or output that outgrew the
  // buffer. Our own `.kill()` sends SIGKILL (see `runCommand`).
  if (error.timedOut || error.isCanceled || error.isMaxBuffer) return false;
  // A shell reports a child killed by signal N as exit code 128 + N.
  return (
    error.signal === 'SIGTERM' ||
    error.signal === 'SIGINT' ||
    error.exitCode === 143 ||
    error.exitCode === 130
  );
}

/**
 * Name a git command by its subcommand, such as `git log`, leaving out its arguments. A command
 * with only options, such as `git --version`, is named by its first one.
 *
 * @param args The command's arguments, after `git`.
 *
 * @returns The command's name.
 */
function gitCommandName(args: readonly string[]) {
  // The value of `-c` or `-C` is a separate argument, so it isn't the subcommand.
  const subcommand = args.find(
    (argument, index) => !argument.startsWith('-') && !['-c', '-C'].includes(args[index - 1])
  );
  return `git ${subcommand ?? args[0]}`;
}

/**
 * Groups a failed git command by its subcommand and how it failed, rather than by its message.
 * The message holds the full command line and exit code or signal, so Sentry would otherwise open a
 * new issue for every branch name, path, flag, or signal.
 *
 * @param error The captured exception: a `GitError` from the git module, or execa's error for git
 * run elsewhere.
 *
 * @returns The fingerprint, or `undefined` when the error is not a failed git command.
 */
function gitCommandFingerprint(error: unknown): string[] | undefined {
  if (error instanceof GitError) return gitErrorFingerprint(error);
  if (!(error instanceof ExecaError)) return;
  const [program, ...args] = parseCommandString(error.command);
  if (program !== 'git') return;
  const gitCommand = gitCommandName(args);

  // execa kills git when its output outgrows the buffer. That repeats on every run, so keep it
  // apart from other kills, such as the operating system's when memory runs out.
  if (error.isMaxBuffer) return ['git-command-max-buffer', gitCommand];
  // A shell reports a child killed by signal N as exit code 128 + N. Git itself exits with 128
  // (fatal) or 129 (usage), so only higher codes mean a signal, such as 137 for SIGKILL.
  if (error.signal || (error.exitCode !== undefined && error.exitCode > 129)) {
    return ['git-command-killed', gitCommand];
  }
  // A command that never started, such as one with a missing `cwd`, has no exit code.
  return ['git-command-failed', gitCommand, `exit code ${error.exitCode ?? 'none'}`];
}

/**
 * Groups a failure from the git module by its kind and the subcommand that hit it, such as a
 * timeout of `git log`.
 *
 * @param error The git module's error.
 *
 * @returns The fingerprint.
 */
function gitErrorFingerprint(error: GitError) {
  // A command that failed for no reason of its own kind keeps the grouping of execa's error, which
  // tells a killed git from one that exited.
  return error.kind === 'failed' && error.cause instanceof ExecaError
    ? gitCommandFingerprint(error.cause)
    : [`git-${error.kind}`, gitCommandName(error.command.slice(1))];
}

/**
 * Whether an event should be dropped because its error isn't ours to fix, so reporting it only
 * buries our own bugs: a user error, such as a failing Storybook build or a dirty workspace, which
 * the output already explains; a command a cancelled CI job or Ctrl+C stopped; or an error marked
 * with `markNotOurBug` where it was thrown, such as a dependency install that failed in the user's
 * environment, either itself or as the cause of the error that wraps it.
 *
 * @param error The captured exception.
 *
 * @returns True when the event should not be sent.
 */
function shouldDrop(error: unknown) {
  return (
    (error instanceof TaskFailure && error.userError) ||
    stoppedFromOutside(error) ||
    isNotOurBug(error)
  );
}

/**
 * Drop failures that aren't ours to fix, remove ANSI escape codes from Sentry ErrorEvents, group
 * failed git commands by subcommand, and redact the logger's secrets.
 *
 * @param event An event containing a captured exception.
 * @param hint The event hint, which holds the original exception.
 *
 * @returns The modified event, or `null` when it should not be sent.
 */
function filterErrorEvent(event: Sentry.ErrorEvent, hint: Sentry.EventHint) {
  if (shouldDrop(hint.originalException)) {
    // eslint-disable-next-line unicorn/no-null
    return null;
  }
  // A fingerprint set where the error was captured is more specific, so keep it.
  event.fingerprint ??= gitCommandFingerprint(hint.originalException);
  // Remove ANSI escape codes from error messages
  if (event.message) {
    event.message = stripAnsi(event.message);
  }
  // And from exception messages
  if (event.exception?.values) {
    for (const [index, exception] of event.exception.values.entries()) {
      if (exception.value) {
        event.exception.values[index].value = stripAnsi(exception.value);
      }
    }
  }
  // The CLI prints tokens, such as in "Invalid --project-token", and every printed line becomes a
  // breadcrumb on later events. Users sometimes pass other credentials as tokens, so redact them,
  // and anything shaped like a token, in every string value of the event. Leave out
  // `sdkProcessingMetadata`: it holds Sentry's own scope objects, which have circular references,
  // and the SDK sends only its sampling context.
  const { sdkProcessingMetadata, ...sent } = event;
  return Object.assign(event, redactTokens(scrubSecrets(sent, getRedactedSecrets())));
}

/**
 * Remove ANSI escape codes from console breadcrumbs, skip breadcrumbs for empty lines, and redact
 * token-shaped strings from messages. Breadcrumb data is redacted in `filterErrorEvent` instead:
 * here it holds the raw values an integration recorded, which can have circular references.
 *
 * @param breadcrumb A breadcrumb captured by Sentry.
 *
 * @returns The modified breadcrumb, or `null` when it is not desired.
 */
function filterBreadcrumb(breadcrumb: Sentry.Breadcrumb) {
  if (breadcrumb.category === 'console') {
    // Do not send breadcrumbs for console newlines
    if (breadcrumb.message === '') {
      // eslint-disable-next-line unicorn/no-null
      return null;
    }
    // Otherwise remove ANSI escape codes
    if (breadcrumb.message) {
      breadcrumb.message = stripAnsi(breadcrumb.message);
    }
  }
  if (breadcrumb.message) {
    breadcrumb.message = breadcrumb.message.replaceAll(TOKEN_PATTERN, '<redacted>');
  }
  return breadcrumb;
}

/**
 * Whether the CLI talks to production Chromatic: the default index, or a `chromatic.com` host.
 * Staging, dev, PR apps, and local indexes are Chromatic's own test runs.
 *
 * @param indexUrl The `CHROMATIC_INDEX_URL` the run uses, if any.
 *
 * @returns true for production Chromatic.
 */
function isProductionIndex(indexUrl: string | undefined) {
  // Only an unset variable gets the default index; an empty one is an invalid URL.
  if (indexUrl === undefined) return true;
  try {
    const { hostname } = new URL(indexUrl);
    return hostname === 'chromatic.com' || hostname.endsWith('.chromatic.com');
  } catch {
    // A malformed URL can't reach any index, so its failures are not worth reporting.
    return false;
  }
}

// By default, only release builds (built with `SENTRY_ENVIRONMENT=production`, see tsdown.config.ts)
// that talk to production Chromatic report. Other runs, such as CI builds of this repo or runs
// against staging, can opt in with DISABLE_ERROR_MONITORING=false and report as `development`.
const isCustomerRun =
  process.env.SENTRY_ENVIRONMENT === 'production' &&
  isProductionIndex(process.env.CHROMATIC_INDEX_URL);

// Whatever reads the CLI's output can close it early, such as a CI runner or a pipe into `head`.
// Later writes then fail with EPIPE, which isn't ours to report, so mark the error as the stream
// emits it. An `error` listener would change what happens next: Node's console ignores its own
// failed writes only while a stream has none, so the CLI would crash on the next log line.
for (const stream of [process.stdout, process.stderr]) {
  const emit = stream.emit.bind(stream);
  stream.emit = ((event: string | symbol, ...args: unknown[]) => {
    const [err] = args;
    if (
      event === 'error' &&
      err instanceof Error &&
      (err as NodeJS.ErrnoException).code === 'EPIPE'
    ) {
      markNotOurBug(err);
    }
    return emit(event, ...args);
  }) as typeof stream.emit;
}

Sentry.init({
  dsn: 'https://4fa173db2ef3fb073b8ea153a5466d28@o4504181686599680.ingest.us.sentry.io/4507930289373184',
  release: process.env.SENTRY_RELEASE || process.env.npm_package_version,
  dist: process.env.SENTRY_DIST,
  sampleRate: 1,
  environment: isCustomerRun ? 'production' : 'development',
  enabled:
    process.env.DISABLE_ERROR_MONITORING === 'false' ||
    (process.env.DISABLE_ERROR_MONITORING !== 'true' && isCustomerRun),
  enableTracing: false,
  integrations: [],
  initialScope: {
    tags: {
      version: process.env.npm_package_version,
      index_url: process.env.CHROMATIC_INDEX_URL,
    },
  },
  beforeSend: filterErrorEvent,
  beforeBreadcrumb: filterBreadcrumb,
  // Increase max message length to prevent truncation of long error messages
  // Default is 250
  // Max is 8192
  maxValueLength: 500,
});
