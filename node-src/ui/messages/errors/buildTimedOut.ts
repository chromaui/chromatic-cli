import chalk from 'chalk';
import { EOL } from 'os';
import { dedent } from 'ts-dedent';

import { error, info } from '../../components/icons';

export default ({
  buildCommand,
  buildLogFile,
  timeout,
  buildLog,
}: {
  buildCommand?: string;
  buildLogFile?: string;
  timeout: number;
  buildLog?: string;
}) => {
  const lines = buildLog?.split(EOL).filter((line) => line && !line.startsWith('<s>')) || [];
  return [
    dedent(chalk`
      ${error} The build command timed out after ${timeout}ms:
      {dim ${buildCommand}}

      To allow more time, set {bold STORYBOOK_BUILD_TIMEOUT} to a higher number of milliseconds.
    `),
    buildLogFile && chalk`${info} Build command output:\n{dim ${buildLogFile}}`,
    lines.join('\n'),
  ]
    .filter(Boolean)
    .join('\n\n');
};
