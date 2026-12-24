import pluralize from 'pluralize';

import { isE2EBuild } from '../../lib/e2eUtils';
import { getDuration } from '../../lib/tasks';
import { Context } from '../../types';
import { suiteType, testType } from './utilities';

export const initial = (ctx: Context) => ({
  title: `Test your ${suiteType(ctx)}`,
});

export const dryRun = (ctx: Context) => ({
  status: 'skipped',
  title: `Test your ${suiteType(ctx)}`,
  output: 'Skipped due to --dry-run',
});

export const stats = ({
  build,
}: {
  build: {
    actualCaptureCount: number;
    actualTestCount: number;
    specCount: number;
    componentCount: number;
    testCount: number;
    changeCount: number;
    errorCount: number;
  };
}) => {
  return {
    tests: pluralize('test', build.actualTestCount, true),
    errors: pluralize('component error', build.errorCount, true),
    e2eErrors: pluralize('test error', build.errorCount, true),
    changes: pluralize('change', build.changeCount, true),
    stories: pluralize('story', build.specCount, true),
    e2eTests: pluralize('test', build.specCount, true),
    components: pluralize('component', build.componentCount, true),
    skips: pluralize('test', build.testCount - build.actualTestCount, true),
    snapshots: pluralize('snapshot', build.actualCaptureCount, true),
  };
};

export const pending = (
  // `runTask` renders this pending state before the task body runs, so it must survive `--dry-run`,
  // where verify never stores a tested build. `ctx.build` is then undefined or, with
  // `--only-changed`, gitInfo's baseline build, which has no test counts.
  ctx: Pick<Context, 'options' | 'turboSnapOutcome'> & Partial<Pick<Context, 'build'>>,
  { cursor = 0, label = '' } = {}
) => {
  const { build, options } = ctx;
  const turboSnapped = isTurboSnapped(ctx);
  if (!build || options.dryRun) {
    return {
      status: 'pending',
      title: `Test your ${suiteType({ options })}`,
      output: 'This may take a few minutes',
    };
  }
  if (build.actualTestCount === 0) {
    return {
      status: 'pending',
      title: 'Finalizing build',
      output: turboSnapped ? 'All tests skipped' : 'No tests run',
    };
  }

  return {
    status: 'pending',
    title: runningTestsTitle(build, options, turboSnapped),
    output: cursor ? testProgress(build, options, cursor, label) : 'This may take a few minutes',
  };
};

const isTurboSnapped = ({
  turboSnapOutcome = { mechanism: 'none' },
}: Pick<Context, 'turboSnapOutcome'>) =>
  turboSnapOutcome.mechanism !== 'none' && !turboSnapOutcome.bailed;

const runningTestsTitle = (
  build: Context['build'],
  options: Context['options'],
  turboSnapped: boolean
) => {
  const { tests, skips } = stats({ build });
  // E2E builds leave the unit out, so they read `Running N tests` rather than
  // `Running N tests for tests`.
  const unit = isE2EBuild(options) ? '' : ` for ${pluralize(testType({ options }))}`;
  const matching = options.onlyStoryNames
    ? `${unit} matching ${options.onlyStoryNames.map((v) => `'${v}'`).join(', ')}`
    : '';
  const affected = turboSnapped ? ' potentially affected by recent changes' : '';
  const skipping = build.testCount > build.actualTestCount ? ` (skipping ${skips})` : '';
  return `Running ${tests}${matching}${affected}${skipping}`;
};

const testProgress = (
  build: Context['build'],
  options: Context['options'],
  cursor: number,
  label: string
) => {
  const { errors, e2eErrors } = stats({ build });
  // The cursor is a 1-based "now capturing" index (`actualTestCount - inProgressCount + 1`), so it
  // reaches `actualTestCount + 1` once nothing is in progress. Clamp it so the label never exceeds 100%.
  const boundedCursor = Math.min(cursor, build.actualTestCount);
  const percentage = Math.round((boundedCursor / build.actualTestCount) * 100);
  const counts = `${boundedCursor}/${build.actualTestCount}`;

  let errs = '';
  if (build.errorCount) {
    errs = isE2EBuild(options) ? `(${e2eErrors}) ` : `(${errors}) `;
  }
  return `${percentage}% ${counts} ${errs} ${label}`;
};

const buildPassed = (ctx: Context) => {
  const { snapshots, components, stories, e2eTests } = stats(ctx);
  const output = isE2EBuild(ctx.options)
    ? `Tested ${e2eTests}; captured ${snapshots} in ${getDuration(ctx)}`
    : `Tested ${stories} across ${components}; captured ${snapshots} in ${getDuration(ctx)}`;

  return {
    status: 'success',
    title: `Build ${ctx.build.number} passed!`,
    output,
  };
};

const buildComplete = (ctx: Context) => {
  const { snapshots, components, stories, e2eTests } = stats(ctx);
  const output = isE2EBuild(ctx.options)
    ? `Tested ${e2eTests}; captured ${snapshots} in ${getDuration(ctx)}`
    : `Tested ${stories} across ${components}; captured ${snapshots} in ${getDuration(ctx)}`;

  return {
    status: 'success',
    title: ctx.build.autoAcceptChanges
      ? `Build ${ctx.build.number} auto-accepted`
      : `Build ${ctx.build.number} completed`,
    output,
  };
};

const buildBroken = (ctx: Context) => {
  const { snapshots, components, stories, e2eTests, errors, e2eErrors } = stats(ctx);
  const output = isE2EBuild(ctx.options)
    ? `Tested ${e2eTests}; captured ${snapshots} and found ${e2eErrors}`
    : `Tested ${stories} across ${components}; captured ${snapshots} and found ${errors}`;

  return {
    status: 'error',
    title: `Build ${ctx.build.number} failed after ${getDuration(ctx)}`,
    output,
  };
};

const buildFailed = (ctx: Context) => {
  return {
    status: 'error',
    title: `Build ${ctx.build.number} failed due to system error`,
    output: `Please try again, or contact us if the problem persists`,
  };
};

const buildCanceled = (ctx: Context) => {
  return {
    status: 'error',
    title: `Build ${ctx.build.number} canceled`,
    output: `Someone canceled the build before it completed`,
  };
};

export const skipped = (ctx: Context) => {
  return {
    status: 'skipped',
    title: `Test your ${suiteType(ctx)}`,
    output: ctx.isPublishOnly
      ? `No UI tests or UI review enabled`
      : `Skipped due to ${ctx.options.list ? '--list' : '--exit-once-uploaded'}`,
  };
};

// The snapshot task's terminal state. All completed build outcomes return through
// `renderer.succeed`. Broken, failed and canceled builds have `status: 'error'`, which renders them
// with the failed mark.
export const success = (ctx: Context) => {
  switch (ctx.build.status) {
    case 'PASSED':
      return buildPassed(ctx);
    case 'BROKEN':
      return buildBroken(ctx);
    case 'FAILED':
      return buildFailed(ctx);
    case 'CANCELLED':
      return buildCanceled(ctx);
    default:
      return buildComplete(ctx);
  }
};
