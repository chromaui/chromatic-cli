import { describe, expect, it } from 'vitest';

import { doctorCommand } from './rerunHint';

describe('doctorCommand', () => {
  it('repeats the arguments doctor ran with, without its own flags or a token', () => {
    expect(
      doctorCommand(
        ['--config-file', 'my config.json', '-t', 'chpt_secret', '--only-changed=release/*', '-y'],
        ['--fix']
      )
    ).toBe("npx chromatic doctor --config-file 'my config.json' '--only-changed=release/*' --fix");
    expect(
      doctorCommand(['--project-token=chpt_secret', '--fix', '-c', "it's.json"], ['--fix'])
    ).toBe(String.raw`npx chromatic doctor -c 'it'\''s.json' --fix`);
  });

  it('replaces the flags it adds, with their values', () => {
    expect(
      doctorCommand(
        ['--project', 'ui', '--apply', 'a.fix', '--apply=b.fix', '-c', 'x.json', '--yes'],
        ['--project', '.', '--apply', 'c.fix']
      )
    ).toBe('npx chromatic doctor -c x.json --project . --apply c.fix');
  });

  it('leaves out a token in every form the parser takes', () => {
    for (const argv of [
      ['--projectToken', 'chpt_secret'],
      ['--projectToken=chpt_secret'],
      ['-yt', 'chpt_secret'],
      ['-tchpt_secret'],
      ['-tchpt_secrett'],
      ['-y'],
    ]) {
      expect(doctorCommand([...argv, '--project', 'ui'], ['--fix'])).toBe(
        'npx chromatic doctor --project ui --fix'
      );
    }
    expect(doctorCommand(['-yc', 'a.json'], ['--fix'])).toBe(
      'npx chromatic doctor -c a.json --fix'
    );
    // A value attached with = is the option's, not more flags.
    expect(doctorCommand(['-c=my.json', '-c=test.json', '-t=chpt_secret'], ['--fix'])).toBe(
      'npx chromatic doctor -c=my.json -c=test.json --fix'
    );
  });
});
