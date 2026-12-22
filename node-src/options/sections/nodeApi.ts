import type { InitialContext } from '../..';
import type { Environment } from '../../lib/getEnvironment';
import type { Logger } from '../../lib/log';
import type { PublicContext, TaskProgress } from '../../types';
import { defineSection, optional, required } from '../rows';

export const NODE_API = defineSection('Node API only', {
  userToken: {
    value: optional<string>(),
    nodeApiOnly: "the Visual Tests addon signs in with the user's token instead of a project token",
  },
  inAction: {
    value: required<boolean>(),
    nodeApiOnly: 'the GitHub Action passes it to run()',
  },
  isLocalBuild: {
    value: required<boolean>(),
    nodeApiOnly: 'the Visual Tests addon marks its builds as local',
  },
  url: {
    value: optional<string>(),
    nodeApiOnly: 'nothing in this package sets it',
  },
  experimental_onTaskStart: {
    value: optional<(ctx: PublicContext) => void>(),
    nodeApiOnly: 'the Visual Tests addon shows progress',
    comment: 'A callback that is called at the start of each task',
  },
  experimental_onTaskError: {
    value:
      optional<
        (
          ctx: InitialContext,
          {
            formattedError,
            originalError,
          }: { formattedError: string; originalError: Error | Error[] }
        ) => void
      >(),
    nodeApiOnly: 'the Visual Tests addon shows errors',
    comment: 'A callback that is called if a task fails',
  },
  experimental_onTaskProgress: {
    value: optional<(ctx: PublicContext, status: TaskProgress) => void>(),
    nodeApiOnly: 'the Visual Tests addon shows progress',
    comment: 'A callback that is called during tasks that have incremental progress',
  },
  experimental_onTaskComplete: {
    value: optional<(ctx: PublicContext) => void>(),
    nodeApiOnly: 'the Visual Tests addon shows progress',
    comment: 'A callback that is called at the completion of each task',
  },
  experimental_abortSignal: {
    value: optional<AbortSignal>(),
    nodeApiOnly: 'the Visual Tests addon cancels builds',
    comment: 'An AbortSignal that terminates the build if aborted',
  },
  log: {
    value: optional<Logger>(),
    nodeApiOnly: 'a caller-supplied logger',
    comment: 'Logger object',
  },
  sessionId: {
    value: optional<string>(),
    nodeApiOnly: 'a caller that runs several builds groups them',
    comment: 'Session ID',
  },
  env: {
    value: optional<Environment>(),
    nodeApiOnly: 'a caller-supplied environment',
    comment: 'Environment variables',
  },
});
