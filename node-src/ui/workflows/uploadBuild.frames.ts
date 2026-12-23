import { clackProgressBarRenderer } from '../../renderer/engine/clack/progressRenderer';
import { clackSpinnerRenderer } from '../../renderer/engine/clack/spinnerRenderer';
import { CaptureStep, captureSteps } from '../../renderer/storybook/captureTask';
import { environment, options } from '../../renderer/storybook/fixtures';
import { Context, Task } from '../../types';
import { authenticated, authenticating } from '../tasks/auth';
import { pending as buildPending, success as buildSuccess } from '../tasks/build';
import { pending as gitInfoPending, success as gitInfoSuccess } from '../tasks/gitInfo';
import { pending as initializePending, success as initializeSuccess } from '../tasks/initialize';
import { success as prepareSuccess, validating } from '../tasks/prepare';
import {
  pending as snapshotPending,
  skipped as snapshotSkipped,
  success as snapshotSuccess,
} from '../tasks/snapshot';
import {
  pending as storybookInfoPending,
  success as storybookInfoSuccess,
} from '../tasks/storybookInfo';
import {
  starting as uploadStarting,
  success as uploadSuccess,
  uploading as uploadUploading,
} from '../tasks/upload';
import { pending as verifyPending, success as verifySuccess } from '../tasks/verify';

// Node-side scenarios for a whole publish run. The `?clack` Vite plugin runs this module in Node,
// drives each step's real Clack renderer in order into one frame (as `runSteps` does), and hands
// the ANSI strings to the browser stories (`uploadBuild.stories.ts`, `uploadBuildE2E.stories.ts`).
// Each export shows the run while one step is in progress, or after the last step finished.

const git = { commit: 'a32af7e265aa08e4a16d', branch: 'feat/new-ui', parentCommits: ['a', 'b'] };
const announcedBuild = { number: 42 };
const build = {
  number: 42,
  webUrl: 'https://www.chromatic.com/build?appId=59c59bd0183bd100364e1d57&number=42',
  app: { setupUrl: 'https://www.chromatic.com/setup?appId=59c59bd0183bd100364e1d57' },
  errorCount: 1,
  changeCount: 2,
  testCount: 10,
  actualTestCount: 10,
  actualCaptureCount: 20,
  componentCount: 5,
  specCount: 8,
  features: { uiTests: true },
};

interface Variant {
  ctx: Context;
  buildCommand: string;
  buildLogFile: string;
  snapshotLabel: string;
}

const spinner = (state: Task, startingState: Task): CaptureStep => ({
  state,
  startingState,
  makeRenderer: clackSpinnerRenderer,
});
const progressBar = (state: Task, startingState: Task): CaptureStep => ({
  state,
  startingState,
  makeRenderer: clackProgressBarRenderer,
});

function scenarios({ ctx, buildCommand, buildLogFile, snapshotLabel }: Variant) {
  const timed = { ...ctx, now: 0 };
  const uploadStart = uploadStarting(ctx);
  const snapshotStart = snapshotPending({ ...ctx, build } as Context);
  const auth = authenticating({ env: environment } as Context);
  const gitInfo = gitInfoPending();
  const storybookInfo = storybookInfoPending(ctx);
  const initialize = initializePending();
  const buildStart = buildPending(ctx);
  const verify = verifyPending(ctx);

  const done = [
    { state: authenticated({ env: environment, options } as Context), startingState: auth },
    { state: gitInfoSuccess({ git, options } as Context), startingState: gitInfo },
    { state: storybookInfoSuccess(ctx), startingState: storybookInfo },
    { state: initializeSuccess({ announcedBuild } as Context), startingState: initialize },
    spinner(buildSuccess({ ...timed, startedAt: -32_100, buildLogFile }), buildStart),
    { state: prepareSuccess(ctx), startingState: validating(ctx) },
    progressBar(
      uploadSuccess({
        ...timed,
        startedAt: -54_321,
        uploadedBytes: 1_234_567,
        uploadedFiles: 42,
        fileInfo: { paths: { length: 42 } },
      } as Context),
      uploadStart
    ),
  ];
  // Every step through upload finished, then verify and snapshot end as each scenario says.
  const run = (count: number, ...rest: CaptureStep[]) =>
    captureSteps([...done.slice(0, count), ...rest]);
  const finished = (verified: Partial<Context>, snapshot: Task) =>
    run(
      done.length,
      spinner(verifySuccess({ ...ctx, build, ...verified } as Context), verify),
      progressBar(snapshot, snapshotStart)
    );
  const snapshotDone = (status?: string, extra: Partial<Context['build']> = {}) =>
    snapshotSuccess({
      ...timed,
      startedAt: -123_456,
      build: { ...build, status, ...extra },
    } as any);

  return {
    Authenticating: () => run(0, { state: auth }),
    RetrievingGitInfo: () => run(1, { state: gitInfo }),
    RetrievingStorybookInfo: () => run(2, { state: storybookInfo }),
    Initializing: () => run(3, { state: initialize }),
    Building: () =>
      run(
        4,
        spinner(
          {
            status: 'updating',
            title: buildStart.title,
            output: `Running command: ${buildCommand}`,
          },
          buildStart
        )
      ),
    Uploading: () =>
      run(
        6,
        progressBar(
          {
            status: 'updating',
            title: uploadStart.title,
            output: uploadUploading(ctx, { percentage: 42 }).output,
            progress: { progress: 42, total: 100, unit: 'bytes' },
          },
          uploadStart
        )
      ),
    Verifying: () => run(done.length, spinner(verify, verify)),
    Snapshotting: () => {
      const current = snapshotPending({ ...ctx, build } as Context, {
        cursor: 6,
        label: snapshotLabel,
      });
      return run(
        done.length,
        spinner(verifySuccess({ ...ctx, build } as Context), verify),
        progressBar(
          {
            status: 'updating',
            title: current.title,
            output: current.output,
            progress: { progress: 6, total: build.actualTestCount, unit: 'snapshots' },
          },
          snapshotStart
        )
      );
    },
    Passed: () => finished({}, snapshotDone('PASSED')),
    ChangesFound: () => finished({}, snapshotDone()),
    FirstBuild: () =>
      finished({ isOnboarding: true }, snapshotDone(undefined, { autoAcceptChanges: true })),
    Published: () =>
      finished({ isPublishOnly: true }, snapshotSkipped({ ...ctx, isPublishOnly: true })),
  };
}

export const {
  Authenticating,
  RetrievingGitInfo,
  RetrievingStorybookInfo,
  Initializing,
  Building,
  Uploading,
  Verifying,
  Snapshotting,
  Passed,
  ChangesFound,
  FirstBuild,
  Published,
} = scenarios({
  ctx: { options: {} } as Context,
  buildCommand: 'yarn run build-storybook -o storybook-static',
  buildLogFile: '/users/me/project/build-storybook.log',
  snapshotLabel: 'ComponentName › StoryName',
});

export const {
  Authenticating: AuthenticatingE2E,
  RetrievingGitInfo: RetrievingGitInfoE2E,
  RetrievingStorybookInfo: RetrievingStorybookInfoE2E,
  Initializing: InitializingE2E,
  Building: BuildingE2E,
  Uploading: UploadingE2E,
  Verifying: VerifyingE2E,
  Snapshotting: SnapshottingE2E,
  Passed: PassedE2E,
  ChangesFound: ChangesFoundE2E,
  FirstBuild: FirstBuildE2E,
  Published: PublishedE2E,
} = scenarios({
  ctx: { options: { playwright: true } } as Context,
  buildCommand: 'yarn build-archive-storybook',
  buildLogFile: '/users/me/project/build-archive.log',
  snapshotLabel: 'Snapshot #1 w1280h720',
});
