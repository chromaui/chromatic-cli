import { type BuildOutcome, ourFailure, userFailure } from '../../failure';
import { delay } from '../../lib/utilities';
import { Context, Deps } from '../../types';
import brokenStorybook from '../../ui/messages/errors/brokenStorybook';
import listingStories from '../../ui/messages/info/listingStories';
import storybookPublished from '../../ui/messages/info/storybookPublished';
import turboSnapEnabled from '../../ui/messages/info/turboSnapEnabled';
import buildLimited from '../../ui/messages/warnings/buildLimited';
import paymentRequired from '../../ui/messages/warnings/paymentRequired';
import snapshotQuotaReached from '../../ui/messages/warnings/snapshotQuotaReached';
import turboSnapUnavailable from '../../ui/messages/warnings/turboSnapUnavailable';
import { awaitingUpgrades, publishFailed, runOnlyFiles, runOnlyNames } from '../../ui/tasks/verify';

const StartedBuildQuery = `
  query StartedBuildQuery($number: Int!) {
    app {
      build(number: $number) {
        startedAt
        failureReason
        upgradeBuilds {
          completedAt
        }
      }
    }
  }
`;

interface StartedBuildQueryResult {
  app: {
    build: {
      startedAt?: number;
      failureReason?: string;
      upgradeBuilds?: {
        completedAt?: number;
      }[];
    };
  };
}

// these fields must be part of authorizedBuildFieldsViaAppCode in the public api
const VerifyBuildQuery = `
  query VerifyBuildQuery($number: Int!) {
    app {
      build(number: $number) {
        id
        number
        status(legacy: false)
        specCount
        componentCount
        testCount
        changeCount
        errorCount: testCount(statuses: [BROKEN])
        actualTestCount: testCount(statuses: [IN_PROGRESS])
        actualCaptureCount
        inheritedCaptureCount
        interactionTestFailuresCount
        webUrl
        browsers {
          browser
        }
        features {
          uiTests
          uiReview
          isReactNativeApp
          accessibilityTests {
            enabled
          }
        }
        autoAcceptChanges
        turboSnapEnabled
        wasLimited
        app {
          manageUrl
          setupUrl
          account {
            exceededThreshold
            paymentRequired
            billingUrl
          }
          repository {
            provider
          }
        }
        tests {
          spec {
            name
            component {
              name
              displayName
            }
          }
          parameters {
            viewport
            viewportIsDefault
          }
          mode {
            name
          }
        }
      }
    }
  }
`;

interface VerifyBuildQueryResult {
  app: {
    build: Context['build'];
  };
}

export interface VerifyBuildInput {
  announcedBuild: Context['announcedBuild'];
  build: Context['build'];
  storybookUrl?: string;
  options: Context['options'];
  onlyStoryFiles?: string[];
  // Whether exitOnceUploaded is on for the build's branch, from branchOption.
  exitOnceUploaded: boolean;
  turboSnap?: Context['turboSnap'];
  turboSnapOutcome?: Context['turboSnapOutcome'];
  isReactNativeApp?: boolean;
}

export interface VerifyBuildResult {
  build: Context['build'];
  isPublishOnly: boolean;
  skipSnapshots: boolean;
  // How a limited build ends (quota, payment, or another limit), which `applyVerifyOutput` records.
  limitOutcome?: Extract<
    BuildOutcome,
    'ACCOUNT_QUOTA_REACHED' | 'ACCOUNT_PAYMENT_REQUIRED' | 'BUILD_WAS_LIMITED'
  >;
}

export const verifyBuild = async (
  deps: Deps,
  input: VerifyBuildInput
): Promise<VerifyBuildResult> => {
  const { client, env, log, report } = deps;
  const { announcedBuild, storybookUrl, exitOnceUploaded } = input;
  const { list } = input.options;

  reportPartialBuild(report, input);

  let build = input.build;
  let timeoutStart = Date.now();
  const waitForBuildToStart = async () => {
    const { number, reportToken } = announcedBuild;
    const variables = { number };
    const options = { headers: { Authorization: `Bearer ${reportToken}` } };

    const {
      app: { build: startedInfo },
    } = await client.runQuery<StartedBuildQueryResult>(StartedBuildQuery, variables, options);

    if (startedInfo.failureReason) {
      log.warn(brokenStorybook(input, { failureReason: startedInfo.failureReason, storybookUrl }));
      throw userFailure('STORYBOOK_BROKEN', publishFailed(input).output);
    }

    if (!startedInfo.startedAt) {
      // Upgrade builds can take a long time to complete, so we can't apply a hard timeout yet,
      // instead we only timeout on the actual build verification, after upgrades are complete.
      if (startedInfo.upgradeBuilds?.some((upgrade) => !upgrade.completedAt)) {
        report({ output: awaitingUpgrades(input, startedInfo.upgradeBuilds).output });
        timeoutStart = Date.now() + env.CHROMATIC_POLL_INTERVAL;
      } else if (Date.now() - timeoutStart > env.STORYBOOK_VERIFY_TIMEOUT) {
        throw ourFailure('VERIFICATION_TIMEOUT', 'Build verification timed out');
      }

      await delay(env.CHROMATIC_POLL_INTERVAL);
      await waitForBuildToStart();
      return;
    }

    const {
      app: { build: startedBuild },
    } = await client.runQuery<VerifyBuildQueryResult>(VerifyBuildQuery, variables, options);
    build = { ...announcedBuild, ...build, ...startedBuild };
  };

  await Promise.race([
    waitForBuildToStart(),
    new Promise((_, reject) =>
      setTimeout(
        reject,
        env.CHROMATIC_UPGRADE_TIMEOUT,
        new Error('Timed out waiting for upgrade builds to complete')
      )
    ),
  ]);

  const isPublishOnly = !build.features?.uiReview && !build.features?.uiTests;

  if (list && build.tests) {
    log.info(listingStories(build.tests));
  }

  logTurboSnapNotice(log, input, build);
  const limitOutcome = warnWhenLimited(log, build);

  if (storybookUrl) {
    log.info(
      storybookPublished({
        storybookUrl,
        build,
        options: input.options,
        isReactNativeApp: input.isReactNativeApp,
      })
    );
  }

  const skipSnapshots = !!(list || isPublishOnly || exitOnceUploaded);

  return { build, isPublishOnly, skipSnapshots, limitOutcome };
};

// It's not possible to set both --only-changed and --only-story-files and/or --only-story-names
// onlyStoryFiles may be passed directly, or calculated via --only-changed. TurboSnap 2.0 ignores the
// calculated ones, so they don't limit what is captured.
function reportPartialBuild(report: Deps['report'], input: VerifyBuildInput) {
  const { onlyStoryNames, onlyStoryFiles = input.onlyStoryFiles } = input.options;
  if (onlyStoryFiles && input.turboSnapOutcome?.mechanism !== 'v2') {
    report(runOnlyFiles(input));
  }
  if (onlyStoryNames) {
    report(runOnlyNames(input));
  }
}

// Warns when TurboSnap is unavailable to the account, or credits it with what the build copied.
function logTurboSnapNotice(log: Deps['log'], input: VerifyBuildInput, build: Context['build']) {
  const { turboSnap, turboSnapOutcome } = input;
  if (!turboSnap) return;
  if (turboSnap.unavailable) {
    log.warn(turboSnapUnavailable({ build }));
  } else if (build.turboSnapEnabled) {
    log.info(turboSnapEnabled({ build, options: input.options, turboSnapOutcome }));
  }
}

/**
 * Warn about a build the index limited, and say how it ends: quota, payment, or another limit.
 *
 * @returns The limit's outcome, or undefined for a build that wasn't limited.
 */
function warnWhenLimited(
  log: Deps['log'],
  build: Context['build']
): VerifyBuildResult['limitOutcome'] {
  if (!build.wasLimited) return;
  const { account } = build.app;
  if (account?.exceededThreshold) {
    log.warn(snapshotQuotaReached(account));
    return 'ACCOUNT_QUOTA_REACHED';
  }
  if (account?.paymentRequired) {
    log.warn(paymentRequired(account));
    return 'ACCOUNT_PAYMENT_REQUIRED';
  }
  // The index limited the build for a reason other than quota or payment.
  if (account) {
    log.warn(buildLimited(account));
  }
  return 'BUILD_WAS_LIMITED';
}
