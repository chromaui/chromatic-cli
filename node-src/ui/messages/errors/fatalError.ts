import chalk from 'chalk';
import pluralize from 'pluralize';
import stripAnsi from 'strip-ansi';
import { dedent } from 'ts-dedent';

import { Context, InitialContext } from '../../..';
import { redact } from '../../../lib/utilities';
import link from '../../components/link';

/**
 * Generate an error message from a fatal error that occurred when executing the CLI.
 *
 * @param ctx The context set when executing the CLI.
 * @param error The error received.
 * @param timestamp When the error occurred.
 *
 * @returns A formatted error message for the provided fatal error.
 */
// TODO: refactor this function
// eslint-disable-next-line complexity
export default function fatalError(
  ctx: Context | InitialContext,
  error: Error | Error[],
  timestamp = new Date().toISOString()
) {
  const { flags, extraOptions, configuration, sessionId, pkg, packageJson } = ctx;
  const { scripts = {} } = packageJson;
  const email = link(pkg.bugs.email);
  const website = link(pkg.docs);
  const errors = [error].flat();

  const {
    git,
    storybook,
    runtimeMetadata,
    exitCode,
    exitCodeKey,
    announcedBuild,
    build = announcedBuild,
    buildCommand,
  } = ctx;

  const debugInfo = redact(
    {
      timestamp,
      sessionId,
      gitVersion: git?.version,
      gitBranch: git?.branch,
      gitSlug: git?.slug,
      fromCI: git?.fromCI,
      ciService: git?.ciService,
      nodePlatform: process?.platform,
      nodeVersion: process?.versions?.node,
      ...runtimeMetadata,
      packageName: pkg.name,
      packageVersion: pkg.version,
      ...(storybook ? { storybook } : {}),
      flags,
      // A Node API caller's `env` can hold tokens and proxy passwords under any key name.
      ...(extraOptions && { extraOptions: { ...extraOptions, env: undefined } }),
      ...(configuration && { configuration }),
      ...('options' in ctx && ctx.options?.isLocalBuild
        ? { isLocalBuild: ctx.options.isLocalBuild }
        : {}),
      ...('options' in ctx && ctx.options?.buildScriptName
        ? { buildScript: scripts[ctx.options.buildScriptName] }
        : {}),
      ...(buildCommand && { buildCommand }),
      exitCode,
      exitCodeKey,
      errorType: errors.map((err) => err.name).join('\n'),
      errorMessage: stripAnsi(errors[0].message.split('\n')[0].trim()),
      ...(build && { build: buildFields(build) }),
    },
    // A Node API caller's `originalArgv` can hold a `--project-token` value.
    'originalArgv',
    'projectToken',
    'reportToken',
    'userToken'
  );

  const stacktraces = errors.map((err) => err.stack).filter(Boolean);
  return [
    errors.map((err) => err.message).join('\n'),
    stacktraces.length > 0
      ? chalk`{dim → View the full ${pluralize('stacktrace', stacktraces.length)} below}\n`
      : '',
    dedent(chalk`
      If you need help, please chat with us at ${website} for the fastest response.
      You can also email the team at ${email} if chat is not an option.

      Please provide us with the above CLI output and the following info:
    `),
    chalk`{bold ${JSON.stringify(debugInfo, undefined, 2)}}`,
    stacktraces.length > 0 ? chalk`\n{dim ${stacktraces.join('\n\n')}}` : '',
  ].join('\n');
}

function buildFields({
  id,
  number,
  storybookUrl = undefined,
  webUrl = undefined,
}: {
  id: string;
  number: number;
  storybookUrl?: string;
  webUrl?: string;
}) {
  return { id, number, ...(storybookUrl && { storybookUrl }), ...(webUrl && { webUrl }) };
}
