import chalk from 'chalk';
import pluralize from 'pluralize';
import stripAnsi from 'strip-ansi';
import { dedent } from 'ts-dedent';

import { Context, InitialContext } from '../../..';
import { redact } from '../../../lib/utilities';
import link from '../../components/link';

export default function fatalError(
  ctx: Context | InitialContext,
  error: Error | Error[],
  timestamp = new Date().toISOString()
) {
  const { pkg } = ctx;
  const email = link(pkg.bugs.email);
  const website = link(pkg.docs);
  const errors = [error].flat();
  const debugInfo = fatalErrorDebugInfo(ctx, errors, timestamp);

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

// The JSON the debug box prints, with tokens redacted.
function fatalErrorDebugInfo(ctx: Context | InitialContext, errors: Error[], timestamp: string) {
  const { flags, extraOptions, configuration, sessionId, pkg, packageJson } = ctx;
  const { scripts = {} } = packageJson;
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

  return redact(
    {
      timestamp,
      sessionId,
      ...gitDebugInfo(git),
      nodePlatform: process.platform,
      nodeVersion: process.versions.node,
      ...runtimeMetadata,
      packageName: pkg.name,
      packageVersion: pkg.version,
      ...(storybook ? { storybook } : {}),
      flags,
      // A Node API caller's `env` can hold tokens and proxy passwords under any key name.
      ...(extraOptions && { extraOptions: { ...extraOptions, env: undefined } }),
      ...(configuration && { configuration }),
      ...optionsDebugInfo(ctx, scripts),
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
}

function gitDebugInfo(git: Context['git'] | undefined) {
  return {
    gitVersion: git?.version,
    gitBranch: git?.branch,
    gitSlug: git?.slug,
    fromCI: git?.fromCI,
    ciService: git?.ciService,
  };
}

// Options exist once a run has resolved them, so a run that failed on its options has none.
function optionsDebugInfo(ctx: Context | InitialContext, scripts: Record<string, string>) {
  if (!('options' in ctx)) return {};
  return {
    ...(ctx.options.isLocalBuild ? { isLocalBuild: ctx.options.isLocalBuild } : {}),
    ...(ctx.options.buildScriptName ? { buildScript: scripts[ctx.options.buildScriptName] } : {}),
  };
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
