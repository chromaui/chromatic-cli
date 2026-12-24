import waitForBuildToComplete, {
  BuildProgressMessage,
  NotifyConnectionError,
  NotifyServiceAuthenticationError,
  NotifyServiceError,
  NotifyServiceMessageTimeoutError,
} from '@cli/waitForBuildToComplete';

import { type BuildOutcome, recordBuildOutcome, reportToSentry } from '../failure';
import { delay, throttle } from '../lib/utilities';
import { branchOption } from '../options';
import { clackProgressBarRenderer } from '../renderer/engine/clack/progressRenderer';
import { step } from '../renderer/steps';
import { Context, Deps, TaskResult } from '../types';
import { testLabel } from '../ui/components/testLabel';
import buildHasChanges from '../ui/messages/errors/buildHasChanges';
import buildHasErrors from '../ui/messages/errors/buildHasErrors';
import buildSummaryMessage, { summaryListsTests } from '../ui/messages/info/buildSummary';
import speedUpCI from '../ui/messages/info/speedUpCI';
import { dryRun, initial, pending, skipped, success } from '../ui/tasks/snapshot';

// `pendingCount`, `acceptedCount` and `deniedCount` are counted by test status, so IGNORED tests are
// excluded by construction. `changeCount` is counted by test result and includes ignored tests.
const SnapshotBuildQuery = `
  query SnapshotBuildQuery($number: Int!) {
    app {
      build(number: $number) {
        id
        status(legacy: false)
        autoAcceptChanges
        inProgressCount: testCount(statuses: [IN_PROGRESS])
        testCount
        changeCount
        errorCount: testCount(statuses: [BROKEN])
        ignoredCount: testCount(statuses: [IGNORED])
        pendingCount: testCount(statuses: [PENDING])
        acceptedCount: testCount(statuses: [ACCEPTED])
        deniedCount: testCount(statuses: [DENIED])
        completedAt
      }
    }
  }
`;

// The most tests each section of the result message lists.
const MAX_LISTED_TESTS = 50;

const testFields = `
  spec { name component { name displayName } }
  parameters { viewport viewportIsDefault }
  mode { id name }
`;

// The result message's counts and lists, fetched once the build completes rather than on every
// poll. The counts replace the ones the last poll read, but the build's status and accepted count
// still come from that poll. The index must allow these aliases (graphql-armor maxAliases) and the
// `hasInteractionFailure` argument.
//
// These reads are not one snapshot. If someone reviews a test between the last poll and this
// query, or while the index resolves its fields one by one, the message can disagree with itself,
// such as a pending count of 0 above a listed pending test. That needs a review to land in the
// one or two requests' time between the last poll and this query returning. It changes only the
// printed text and the counts the run reports (`getRunOutput` reads them from `ctx.build`), never
// the exit code, which comes from the poll's status alone. We accept that rather than make the
// index return one consistent read.
const SnapshotBuildTestsQuery = `
  query SnapshotBuildTestsQuery($number: Int!, $limit: Int!) {
    app {
      build(number: $number) {
        errorCount: testCount(statuses: [BROKEN])
        renderFailureCount: testCount(statuses: [BROKEN], hasInteractionFailure: false)
        renderFailureTests: tests(statuses: [BROKEN], hasInteractionFailure: false, limit: $limit) { ${testFields} }
        interactionFailureCount: testCount(statuses: [BROKEN], hasInteractionFailure: true)
        interactionFailureTests: tests(statuses: [BROKEN], hasInteractionFailure: true, limit: $limit) { ${testFields} }
        deniedCount: testCount(statuses: [DENIED])
        deniedTests: tests(statuses: [DENIED], limit: $limit) { ${testFields} }
        pendingCount: testCount(statuses: [PENDING])
        pendingTests: tests(statuses: [PENDING], limit: $limit) { ${testFields} }
        ignoredCount: testCount(statuses: [IGNORED])
        ignoredTests: tests(statuses: [IGNORED], limit: $limit) { ${testFields} }
      }
    }
  }
`;

interface BuildTestsQueryResult {
  app: {
    build: Pick<
      Context['build'],
      | 'errorCount'
      | 'renderFailureCount'
      | 'renderFailureTests'
      | 'interactionFailureCount'
      | 'interactionFailureTests'
      | 'deniedCount'
      | 'deniedTests'
      | 'pendingCount'
      | 'pendingTests'
      | 'ignoredCount'
      | 'ignoredTests'
    >;
  };
}

interface BuildQueryResult {
  app: {
    build: {
      id: string;
      status: string;
      autoAcceptChanges: boolean;
      inProgressCount: number;
      testCount: number;
      changeCount: number;
      errorCount: number;
      ignoredCount: number;
      pendingCount: number;
      acceptedCount: number;
      deniedCount: number;
      completedAt?: number;
    };
  };
}

// Discriminates which terminal message `applyOutput` logs once the exit code is set; the success
// frame itself is chosen by `transitions.success` branching on the completed `ctx.build.status`.
// `build` carries the polled-to-completion build back to `applyOutput`, which writes it onto
// Context so the success transition reads the completed status.
interface SnapshotOutput {
  outcome: BuildOutcome;
  log?: 'passed' | 'changes' | 'errors';
  build: Context['build'];
}

interface SnapshotInput {
  build: Context['build'];
  skipSnapshots?: boolean;
  uploadedBytes?: number;
  // Whether exitZeroOnChanges is on for the build's branch, from branchOption.
  exitZeroOnChanges: boolean;
  turboSnapOutcome?: Context['turboSnapOutcome'];
}

type SnapshotDeps = Pick<Deps, 'client' | 'log' | 'env' | 'options' | 'report'>;

/**
 * Poll Chromatic until the published build finishes, reporting snapshot-count progress, then map the
 * terminal build status to an exit code and the message the snapshot task should log. Skips itself
 * for `--dry-run` or when verify decided to skip snapshots.
 */
async function snapshotProject(
  deps: SnapshotDeps,
  input: SnapshotInput
): Promise<TaskResult<SnapshotOutput>> {
  const { client, log, env, options } = deps;
  const { skipSnapshots, uploadedBytes, exitZeroOnChanges, turboSnapOutcome } = input;

  if (skipSnapshots || options.dryRun) {
    return { kind: 'skip-self' };
  }

  // Reassigned each poll; the progress reporter and the terminal switch read the latest value.
  let build = input.build;
  const { number, actualTestCount, reportToken } = build;

  logSpeedUpCITip(log, options, build, uploadedBytes);
  const testLabels = progressTestLabels(options, build);

  const updateProgress = throttle(
    ({ cursor, label }) => {
      deps.report({
        output: pending({ build, options, turboSnapOutcome }, { cursor, label }).output,
        progress: { progress: cursor, total: actualTestCount, unit: 'snapshots' },
        build,
      });
    },
    // Avoid spamming the logs with progress updates in non-interactive mode
    options.interactive ? env.CHROMATIC_POLL_INTERVAL : env.CHROMATIC_OUTPUT_INTERVAL
  );

  const uiStateUpdater = (buildProgressData: BuildProgressMessage | Context['build']): void => {
    if (actualTestCount > 0) {
      const { inProgressCount = 0 } = buildProgressData;
      const cursor = actualTestCount - inProgressCount + 1;
      const label = (testLabels && testLabels[cursor - 1]) || '';
      updateProgress({ cursor, label });
    }
  };

  const getCompletedBuild = async (): Promise<Context['build']> => {
    const queryOptions = { headers: { Authorization: `Bearer ${reportToken}` } };
    const data = await client.runQuery<BuildQueryResult>(
      SnapshotBuildQuery,
      { number },
      queryOptions
    );
    build = { ...build, ...data.app.build };

    if (build.completedAt) {
      return build;
    }

    uiStateUpdater(build);

    await delay(env.CHROMATIC_POLL_INTERVAL);
    return getCompletedBuild();
  };

  if (actualTestCount > 0) {
    await waitForBuildToCompleteAndHandleErrors(deps, build.id, uiStateUpdater, reportToken);
  }

  const output = completedOutput(await getCompletedBuild(), exitZeroOnChanges);
  if (listsTests(output)) {
    output.build = { ...output.build, ...(await getResultTests(deps, number, reportToken)) };
  }
  return { kind: 'continue', output };
}

// Local builds (e.g. from the Visual Tests addon) need to wait for results, so don't suggest skipping that.
function logSpeedUpCITip(
  log: Deps['log'],
  options: Deps['options'],
  { app }: Context['build'],
  uploadedBytes: number | undefined
) {
  if (app.repository && uploadedBytes && !options.junitReport && !options.isLocalBuild) {
    log.info(speedUpCI(app.repository.provider, options.inAction));
  }
}

// The test names the interactive progress bar shows, in capture order. Only when the build captures
// every test, so the cursor indexes the list.
function progressTestLabels(
  options: Deps['options'],
  { tests, testCount, actualTestCount }: Context['build']
) {
  return (
    options.interactive && testCount === actualTestCount && tests?.map((test) => testLabel(test))
  );
}

// Maps a completed build's status to its exit code and the message that reports it. A build with
// changes passes when they were auto-accepted or --exit-zero-on-changes applies.
function completedOutput(
  completedBuild: Context['build'],
  exitZeroOnChanges: boolean
): SnapshotOutput {
  switch (completedBuild.status) {
    case 'PASSED':
      return { outcome: 'OK', log: 'passed', build: completedBuild };

    // A reviewer can accept or deny tests while the build runs.
    case 'ACCEPTED':
    case 'PENDING':
    case 'DENIED': {
      return completedBuild.autoAcceptChanges || exitZeroOnChanges
        ? { outcome: 'OK', log: 'passed', build: completedBuild }
        : { outcome: 'BUILD_HAS_CHANGES', log: 'changes', build: completedBuild };
    }

    case 'BROKEN':
      return { outcome: 'BUILD_HAS_ERRORS', log: 'errors', build: completedBuild };

    case 'FAILED':
      return { outcome: 'BUILD_FAILED', build: completedBuild };

    case 'CANCELLED':
      return { outcome: 'BUILD_WAS_CANCELED', build: completedBuild };

    default:
      throw new Error(`Unexpected build status: ${completedBuild.status}`);
  }
}

// Outcomes whose message is the result block, which lists tests. The errors and changes messages
// always are; the passed message is only for a build that passed because of
// --exit-zero-on-changes.
const listsTests = ({ log, build }: SnapshotOutput) =>
  log === 'errors' || log === 'changes' || (log === 'passed' && summaryListsTests(build));

// The poll's counts already decided the exit code, so a failed fetch keeps them and leaves the
// lists out instead of failing a completed build.
async function getResultTests(
  deps: Pick<Deps, 'client' | 'log'>,
  number: number,
  reportToken: string | undefined
): Promise<Partial<BuildTestsQueryResult['app']['build']>> {
  try {
    const data = await deps.client.runQuery<BuildTestsQueryResult>(
      SnapshotBuildTestsQuery,
      { number, limit: MAX_LISTED_TESTS },
      { headers: { Authorization: `Bearer ${reportToken}` } }
    );
    return data.app.build;
  } catch (err) {
    deps.log.debug(`Could not fetch the tests to list in the build result: ${err.message}`);
    return {};
  }
}

async function waitForBuildToCompleteAndHandleErrors(
  deps: Pick<Deps, 'env' | 'log'>,
  buildId: string,
  uiStateUpdater: (buildProgressData: BuildProgressMessage | Context['build']) => void,
  reportToken: string | undefined
) {
  const { env, log } = deps;
  try {
    await waitForBuildToComplete({
      notifyServiceUrl: env.CHROMATIC_NOTIFY_SERVICE_URL,
      buildId,
      progressMessageCallback: uiStateUpdater,
      log,
      headers: {
        Authorization: `Bearer ${reportToken}`,
      },
    });
  } catch (error) {
    reportToSentry(error);
    if (error instanceof NotifyConnectionError) {
      log.debug(
        `Failed to connect to notify service, falling back to polling: code: ${error.statusCode}, original error: ${error.originalError?.message}`
      );
    } else if (error instanceof NotifyServiceMessageTimeoutError) {
      log.debug('Timed out waiting for message from notify service, falling back to polling');
    } else if (error instanceof NotifyServiceAuthenticationError) {
      log.debug(`Error authenticating with notify service: ${error.statusCode} ${error.message}`);
    } else if (error instanceof NotifyServiceError) {
      log.debug(
        `Error getting updates from notify service: ${error.message} code: ${error.statusCode}, reason: ${error.reason}, original error: ${error.originalError?.message}`
      );
    } else {
      log.error(`Unexpected error from notify service: ${error.message}`);
    }
  }
}

const extractSnapshotInput = (ctx: Context): SnapshotInput => ({
  build: ctx.build,
  skipSnapshots: ctx.skipSnapshots,
  uploadedBytes: ctx.uploadedBytes,
  exitZeroOnChanges: branchOption(ctx, 'exitZeroOnChanges'),
  turboSnapOutcome: ctx.turboSnapOutcome,
});

const applySnapshotOutput = (ctx: Context, output: SnapshotOutput) => {
  ctx.build = output.build;
  recordBuildOutcome(ctx, output.outcome);

  switch (output.log) {
    case 'passed':
      ctx.log.info(buildSummaryMessage(ctx));
      return;
    case 'changes':
      ctx.log.error(buildHasChanges(ctx));
      return;
    case 'errors':
      ctx.log.error(buildHasErrors(ctx));
      return;
    default:
      return;
  }
};

export const snapshotStep = step({
  name: 'snapshot',
  title: (ctx) => initial(ctx).title,
  renderer: clackProgressBarRenderer,
  transitions: {
    pending,
    success,
    // Two self-skip reasons share the one `skipped` transition: an upstream verify decision
    // (`ctx.skipSnapshots`: publish-only / --list / --exit-once-uploaded) vs. `--dry-run`.
    skipped: (ctx: Context) => (ctx.skipSnapshots ? skipped(ctx) : dryRun(ctx)),
  },
  extractInput: extractSnapshotInput,
  run: snapshotProject,
  applyOutput: applySnapshotOutput,
});
