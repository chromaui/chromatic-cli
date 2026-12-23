import chalk from 'chalk';
import { EOL } from 'os';
import { dedent } from 'ts-dedent';

import { Context } from '../../../types';
import { info } from '../../components/icons';
import link from '../../components/link';

export const buildFailed = (
  {
    options,
    buildCommand,
    buildLogFile,
    runtimeMetadata,
  }: Pick<Context, 'options' | 'buildCommand' | 'buildLogFile' | 'runtimeMetadata'>,
  { message },
  buildLog?: string
) => {
  const { buildScriptName, buildCommand: buildCommandOption } = options;
  const lines = buildLog?.split(EOL).filter((line) => line && !line.startsWith('<s>')) || [];

  const commandToBuild = buildScriptName || buildCommandOption;
  const packageManager = runtimeMetadata?.packageManager;
  let suggestedRunCommands = chalk`{bold ${commandToBuild}}`;
  if (buildScriptName) {
    suggestedRunCommands = packageManager
      ? chalk`{bold ${packageManager} run ${commandToBuild}}`
      : chalk`{bold npm run ${commandToBuild}} or {bold yarn ${commandToBuild}}`;
  }

  return [
    dedent(chalk`
      The CLI tried to run your {bold ${commandToBuild}} script, but the command failed. This indicates a problem with your Storybook. Here's what to do:

      - Check the Storybook build log printed below.
      - Run ${suggestedRunCommands} yourself and make sure it outputs a valid Storybook by opening the generated {bold index.html} in your browser.
      - Review the build-storybook CLI options at ${link(
        'https://storybook.js.org/docs/api/cli-options#build'
      )}
    `),
    message,
    chalk`${info} Build command:\n{dim ${buildCommand}}`,
    chalk`${info} Runtime metadata:\n{dim ${JSON.stringify(runtimeMetadata, undefined, 2)}}`,
    chalk`${info} Storybook build output:\n{dim ${buildLogFile}}`,
    lines.join(`\n`),
  ].join('\n\n');
};

export const reactNativeBuildFailed = (
  {
    reactNativeBuildLogFile,
    runtimeMetadata,
  }: Pick<Context, 'reactNativeBuildLogFile' | 'runtimeMetadata'>,
  { message },
  buildLog?: string
) => {
  return [
    dedent(chalk`
      The CLI tried to build your React Native app, but failed. This may indicate a problem with your Storybook. Here's what to do:

      - Check the React Native build log.
      - Run the build steps in the log yourself and make sure it outputs a valid APK/APP.
    `),
    message,
    chalk`${info} Runtime metadata:\n{dim ${JSON.stringify(runtimeMetadata, undefined, 2)}}`,
    chalk`${info} Build log:\n{dim ${reactNativeBuildLogFile}}`,
    buildLog,
  ].join('\n\n');
};
