import { Command } from 'commander';

import { adaptArgv, unknownError } from '../node-src/lib/parseCommand';

/**
 * commander's error for a first argument that isn't a command. The word is named only when
 * commander suggests a command for it, since a script can pass a project token, old-style ones
 * too, as its first argument.
 *
 * @param word The first argument, which isn't a flag or a command.
 * @param commands The commands' names.
 *
 * @returns The message.
 */
export function unknownCommandMessage(word: string, commands: string[]) {
  const message = unknownError(word, [...commands, 'help']);
  return message.includes('Did you mean')
    ? message
    : "unknown command: the first argument isn't a chromatic command. Run chromatic help to list the commands.";
}

/**
 * The words, not flags or their values, that a command gets before `--`, leaving out empty ones,
 * which `chromatic doctor "$EXTRA_ARGS"` passes when the variable is empty.
 *
 * @param command The command whose options are declared.
 * @param argv The command's arguments.
 *
 * @returns The words.
 */
export function extraWords(command: Command, argv: string[]) {
  // --version takes no value, though subcommands don't declare it, so `init --version help` asks
  // for help.
  const flagsEnd = argv.includes('--') ? argv.indexOf('--') : argv.length;
  const { args } = adaptArgv(command, [
    ...argv.slice(0, flagsEnd).filter((argument) => argument !== '--version'),
    ...argv.slice(flagsEnd),
  ]);
  const end = args.includes('--') ? args.indexOf('--') : args.length;
  return args.slice(0, end).filter((word) => word !== '' && !/^-./.test(word));
}

/**
 * commander's error for words a command that takes none gets. The words are left out, since a
 * script can pass a project token as one.
 *
 * @param count How many words there are.
 * @param name The command's name, such as `doctor`.
 *
 * @returns The message.
 */
export const extraWordsMessage = (count: number, name: string) =>
  `too many arguments for '${name}'. Expected 0 arguments but got ${count}.`;
