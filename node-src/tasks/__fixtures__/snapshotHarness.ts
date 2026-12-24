/**
 * The context and runner `node-src/tasks/snapshot.*.test.ts` files share to run the snapshot step
 * against a mocked client.
 */
import { vi } from 'vitest';

import TestLogger from '../../lib/testLogger';
import { keepBranchDecisions } from '../../options';
import { snapshotStep } from '../snapshot';

const applySnapshotOutput = snapshotStep.applyOutput;
const extractSnapshotInput = snapshotStep.extractInput;
const snapshotProject = snapshotStep.run;

export const environment = {
  CHROMATIC_POLL_INTERVAL: 0,
  CHROMATIC_OUTPUT_INTERVAL: 0,
  CHROMATIC_NOTIFY_SERVICE_URL: 'wss://test.com',
};
export const log = new TestLogger();

export const createBaseTestContext = () => ({
  client: { runQuery: vi.fn(), setAuthorization: vi.fn() },
  env: environment,
  log,
  options: {},
});

// What gitInfo decides for a branch that turns none of the branch-glob options on.
export const noBranchOptions = {
  onlyChanged: false,
  skip: false,
  autoAcceptChanges: false,
  exitZeroOnChanges: false,
  exitOnceUploaded: false,
  forceRebuild: false,
  ignoreLastBuildOnBranch: false,
};

// Project ctx into the (deps, input) seam the way `runTask` would, run the task body, then fold its
// result back onto ctx so the legacy assertions (ctx.build, ctx.exitCode) keep holding. gitInfo
// would have kept the branch decisions first, with exitZeroOnChanges as given.
export const runSnapshot = async (ctx: any, exitZeroOnChanges = false) => {
  keepBranchDecisions(ctx, { ...noBranchOptions, exitZeroOnChanges });
  const report = vi.fn();
  const deps = { report, client: ctx.client, log: ctx.log, env: ctx.env, options: ctx.options };
  const input = extractSnapshotInput(ctx);
  const result = await snapshotProject(deps, input);
  if (result.kind === 'continue') {
    applySnapshotOutput(ctx, result.output);
  }
  return { result, report };
};
