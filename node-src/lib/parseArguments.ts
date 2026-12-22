import { Command } from 'commander';

import pkg from '../../package.json';
import { addMainOptions, type Flags, parseMainCommand } from '../options';

/**
 * Parse arguments passed to the CLI.
 *
 * @param argv An array of arguments passed from the user.
 *
 * @returns An object containing the parsed arguments.
 */
export default function parseArguments(argv: string[]) {
  const command = addMainOptions(new Command('chromatic').helpOption(false));
  const { flags, input } = parseMainCommand(command, argv);
  return { argv, input, flags: flags as Flags, help: command.helpInformation(), pkg };
}
