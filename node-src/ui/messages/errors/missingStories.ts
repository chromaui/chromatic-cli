import chalk from 'chalk';
import { dedent } from 'ts-dedent';

import { Context } from '../../../types';
import { error } from '../../components/icons';
import link from '../../components/link';

export default ({
  options,
  buildLogFile,
  runtimeMetadata,
}: Pick<Context, 'options' | 'buildLogFile' | 'runtimeMetadata'>) => {
  const { buildScriptName } = options;
  const packageManager = runtimeMetadata?.packageManager;
  const runCommands = packageManager
    ? chalk`{bold ${packageManager} run ${buildScriptName}}`
    : chalk`{bold npm run ${buildScriptName}} or {bold yarn ${buildScriptName}}`;
  return dedent(chalk`
    ${error} {bold Cannot run a build with no stories}

    Your statically built Storybook exposes no stories. This indicates a problem with your Storybook. Here's what to do:

    - Check the build log at {bold ${buildLogFile}}
    - Run ${runCommands} yourself and make sure it outputs a valid Storybook by opening the generated {bold index.html} in your browser.
    - Make sure you haven't accidently ignored all stories. See ${link(
      'https://www.chromatic.com/docs/disable-snapshots/'
    )} for details.
  `);
};
