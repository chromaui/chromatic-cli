import { Command, Option } from 'commander';
import { describe, expect, it } from 'vitest';

import { createDoctorCommand } from '../../bin-src/commands';
import { adaptArgv } from './parseCommand';

// Everything adaptArgv returns, with each missing option by its flags.
const adapted = (command: Command, argv: string[]) => {
  const { missing, ...rest } = adaptArgv(command, argv);
  return { ...rest, missing: missing.map((option) => option.flags) };
};

const NOTHING = { unknown: [], notBoolean: [], missing: [], help: false, repeated: undefined };

// What adaptArgv hands commander and its callers, such as the help check and the word count, for
// each kind of argument. doctor's command has the main command's flags, -y and -h.
describe('adaptArgv', () => {
  it.each<[string[], Partial<ReturnType<typeof adapted>>]>([
    // Words stay in place, and nothing after -- is read as a flag.
    [
      ['a', '--dry-run', 'b', '-', '--', '--zip', 'c'],
      { args: ['a', '--dry-run', 'b', '-', '--', '--zip', 'c'] },
    ],

    // Help is taken out, alone or anywhere in a group of short flags.
    [['--help', 'a'], { args: ['a'], help: true }],
    [['-yh'], { args: ['-y'], help: true }],
    [['-hy'], { args: ['-y'], help: true }],
    // Letters after an unknown one don't ask for help, and only the first unknown one is reported.
    [['-zh'], { args: [], unknown: ['-z'] }],
    [['-zq', 'word'], { args: [], unknown: ['-z'] }],
    [['-zy'], { args: ['-y'], unknown: ['-z'] }],
    [['-zqy'], { args: ['-y'], unknown: ['-z'] }],
    [['-zhy'], { args: ['-y'], unknown: ['-z'] }],
    [['-zyh'], { args: ['-y'], unknown: ['-z'] }],
    // A letter after an unknown one that requires a value takes the next argument, not the rest of
    // its group, which reads on as flags of their own.
    [['-zt', 'x'], { args: ['--project-token=x'], unknown: ['-z'] }],
    [['-zcx', 'word'], { args: ['--config-file='], unknown: ['-z'] }],

    // A short flag's value, attached or after =.
    [['-tchpt_a'], { args: ['--project-token=chpt_a'] }],
    [['-t=x'], { args: ['--project-token=x'] }],
    // -t= adds nothing, even before other arguments.
    [['-t=', '-t', 'x'], { args: ['--project-token=x'] }],
    [
      ['-ca', '-cb'],
      {
        args: ['--config-file=a', '--config-file=b'],
        repeated: 'The flag --config-file can only be set once.',
      },
    ],

    // A value after --no-only-changed is its branch; without one, it's the plain negation.
    [['--no-only-changed', 'main'], { args: ['--only-changed-off=main'] }],
    [['--no-only-changed', '--dry-run'], { args: ['--no-only-changed', '--dry-run'] }],

    // An unknown flag is taken out with the word after it, unless its value is inline.
    [['--foo', 'bar', 'baz'], { args: ['baz'], unknown: ['--foo'] }],
    [['--foo=bar', 'baz'], { args: ['baz'], unknown: ['--foo'] }],
    [['-z', 'word'], { args: [], unknown: ['-z'] }],

    // Booleans: a true or false, inline or next, becomes the flag or its negation.
    [['--dry-run=false', '--zip', 'true'], { args: ['--no-dry-run', '--zip'] }],
    [['--DRY-RUN=1'], { args: ['--dry-run'] }],
    [['-y=true'], { args: ['--yes'] }],
    [['-y=no'], { args: [], notBoolean: ['--yes'] }],
    // A --no- flag reads no true or false after it.
    [['--no-dry-run', 'false'], { args: ['--no-dry-run', 'false'] }],

    // Flags that take a value.
    [['--branch-name', 'x'], { args: ['--branch-name=x'] }],
    [['--branch-name=a=b'], { args: ['--branch-name=a=b'] }],
    [['--branch-name', '-t', 'x'], { args: ['--branch-name=', '--project-token=x'] }],
    [['--branch-name'], { args: [], missing: ['--branch-name <branch>'] }],
    [['--project-token'], { args: [] }],
    [
      ['--skip', 'a', '--skip=b'],
      { args: ['--skip=a', '--skip=b'], repeated: 'The flag --skip can only be set once.' },
    ],
    // A repeatable flag's empty value is kept when it isn't the very last argument.
    [['--project-token=', '--', 'x'], { args: ['--project-token=', '--', 'x'] }],
  ])('reads %j', (argv, expected) => {
    expect(adapted(createDoctorCommand(), argv)).toEqual({ ...NOTHING, ...expected });
  });

  // A flag with a default keeps it when it's bare and not last.
  it('leaves out a bare flag with a default before another flag', () => {
    const command = new Command()
      .addOption(new Option('-s, --stats-file <path>').default('stats.json'))
      .option('-m, --mode <mode>');
    expect(adapted(command, ['--stats-file', '--mode', 'x'])).toEqual({
      ...NOTHING,
      args: ['--mode=x'],
    });
  });

  // No CLI command has these yet: a short flag whose value is optional, and one with no long form.
  it.each<[string[], Partial<ReturnType<typeof adapted>>]>([
    // An optional value takes the rest of the group unless the next letter is an option.
    [['-oz'], { args: ['--opt=z'] }],
    [['-oa'], { args: ['--opt=', '-a'] }],
    [['-x=yes'], { args: [], notBoolean: ['-x'] }],
  ])('reads %j with short-only and optional-value flags', (argv, expected) => {
    const command = new Command().option('-o, --opt [value]').option('-a, --all').option('-x');
    expect(adapted(command, argv)).toEqual({ ...NOTHING, ...expected });
  });
});
