import chalk from 'chalk';
import { dedent } from 'ts-dedent';

import { error, info, success, warning } from './icons';

// Renders task states as plain lines in stories. The CLI renders tasks with Clack instead.
const arrowDown = `↓`;
const arrowRight = `→`;
const chevronRight = `›`;
const spinner = `⠋`;

const icons = {
  initial: chalk.gray(chevronRight),
  pending: chalk.yellow(spinner),
  skipped: chalk.magenta(arrowDown),
  success,
  warning,
  error,
  info,
};

export default ({
  status,
  title,
  output = [],
}: {
  status: keyof typeof icons;
  title: string;
  output: string | string[];
}) => {
  const lines = Array.isArray(output) ? output : dedent(output).split('\n');
  const icon = icons[status] ? `${icons[status]} ` : '';
  return [
    `${icon}${status === 'initial' ? title : chalk.bold(title)}`,
    ...lines.map((line) => chalk.dim(`  ${arrowRight} ${line}`)),
  ].join('\n');
};
