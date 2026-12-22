import { exitCodes, TaskFailure } from '../lib/setExitCode';
import { clackTaskLogRenderer } from '../renderer/engine/clack/taskLogRenderer';
import { step } from '../renderer/steps';
import { Context, Deps, TaskFunction } from '../types';
import invalidProjectId from '../ui/messages/errors/invalidProjectId';
import invalidProjectToken from '../ui/messages/errors/invalidProjectToken';
import missingProjectToken from '../ui/messages/errors/missingProjectToken';
import { authenticated, authenticating, initial } from '../ui/tasks/auth';

const CreateCLITokenMutation = `
  mutation CreateCLITokenMutation($projectId: String!) {
    cliToken: createCLIToken(projectId: $projectId)
  }
`;

// Legacy mutation
export const CreateAppTokenMutation = `
  mutation CreateAppTokenMutation($projectToken: String!) {
    appToken: createAppToken(code: $projectToken)
  }
`;

// Pre-flight query to determine app type before the pipeline reaches storybookInfo.
// This is placed here to avoid adding a new task to the pipeline, which was an accepted
// tradeoff. Ideally this would live in a dedicated appInfo task between auth and
// storybookInfo. The result is a best-effort early signal; announceBuild remains the
// authoritative source for isReactNativeApp.
const AppInfoQuery = `
  query CLIAppInfo {
    app {
      features {
        isReactNativeApp
      }
    }
  }
`;

/** @internal Exported for its unit tests, which build this deps for the task's hooks. */
export type AuthDeps = Pick<Deps, 'client' | 'env' | 'log'>;

/** @internal Exported for its unit tests, which build this input for the task's hooks. */
export type AuthInput =
  | { mode: 'cli'; projectId: string; userToken: string; projectToken: string }
  | { mode: 'app'; projectToken: string };

interface AuthOutput {
  isReactNativeApp: boolean;
}

/**
 * Retrieves an authentication token based on the specified mode.
 *
 * In 'cli' mode, creates a CLI token by authenticating with a user token against
 * the Chromatic API, scoped to a specific project.
 *
 * In 'app' mode, creates an app token by authenticating directly with a project token.
 *
 * @param deps - The authentication dependencies, including the GraphQL client and environment config.
 * @param input - The authentication input, which determines the mode and supplies the required credentials.
 *
 * @returns A promise resolving to the authentication token string.
 */
const getToken = async (deps: AuthDeps, input: AuthInput): Promise<string> => {
  switch (input.mode) {
    case 'cli': {
      const { cliToken } = await deps.client.runQuery<{ cliToken: string }>(
        CreateCLITokenMutation,
        { projectId: input.projectId },
        {
          endpoint: `${deps.env.CHROMATIC_INDEX_URL}/api`,
          headers: { Authorization: `Bearer ${input.userToken}` },
        }
      );
      return cliToken;
    }
    case 'app': {
      const { appToken } = await deps.client.runQuery<{ appToken: string }>(
        CreateAppTokenMutation,
        {
          projectToken: input.projectToken,
        }
      );
      return appToken;
    }
    default: {
      // Need to ensure input is exhaustive but also return a Promise<string> from the default branch to satisfy function return type
      const _exhaustiveCheck: never = input;
      return _exhaustiveCheck;
    }
  }
};

/* eslint-disable-next-line complexity */
const runAuth: TaskFunction<AuthInput, AuthOutput, AuthDeps> = async (deps, input) => {
  try {
    const token = await getToken(deps, input);
    deps.client.setAuthorization(token);
  } catch (error) {
    const message = error?.message;
    // Keep the exit code these failures have always had
    const failure = { exitCode: exitCodes.GRAPHQL_ERROR };
    if (message?.match('No Access')) {
      // A user error, like an invalid token below, so it stays out of Sentry and logs its own message
      const projectId = input.mode === 'cli' ? input.projectId : '';
      const projectIdMessage = invalidProjectId({ projectId });
      deps.log.error(projectIdMessage);
      throw new TaskFailure(projectIdMessage, { ...failure, userError: true });
    }
    if (message?.match('No app with code')) {
      // A user error skips the fatal error block and Sentry, so log the message here. The thrown
      // message leaves out the token, which may be a secret pasted into the wrong option.
      deps.log.error(invalidProjectToken({ projectToken: input.projectToken }));
      throw new TaskFailure('Invalid project token', { ...failure, userError: true });
    }
    throw error;
  }

  // Pre-flight: fetch app type so storybookInfo can skip the build-storybook script
  // check for react-native projects. Skip if projectToken is absent (e.g. cli mode
  // without a project token). On any failure, soft-fail and assume a web storybook —
  // announceBuild will make the authoritative determination.
  let isReactNativeApp = false;
  try {
    const { app } = await deps.client.runQuery<{
      app: { features: { isReactNativeApp: boolean } };
    }>(AppInfoQuery, {});
    isReactNativeApp = app?.features?.isReactNativeApp ?? false;
  } catch {
    deps.log.warn('Failed to fetch app info; assuming web storybook for build script check.');
  }

  return { kind: 'continue', output: { isReactNativeApp } };
};

const applyAuthOutput = (ctx: Context, output: AuthOutput) => {
  ctx.isReactNativeApp = output.isReactNativeApp;
};

const extractInput = (ctx: Context): AuthInput => {
  const { projectId, projectToken, userToken } = ctx.options;
  if (projectId && userToken) {
    return { mode: 'cli', projectId, userToken, projectToken };
  }
  if (!projectToken) {
    throw new Error(missingProjectToken());
  }
  return { mode: 'app', projectToken };
};

export const authStep = step({
  name: 'auth',
  title: initial.title,
  renderer: clackTaskLogRenderer,
  transitions: { pending: authenticating, success: authenticated },
  extractInput,
  run: runAuth,
  applyOutput: applyAuthOutput,
});
