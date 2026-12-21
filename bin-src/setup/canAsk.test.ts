import { afterEach, describe, expect, it, vi } from 'vitest';

import { canAsk } from './canAsk';

const streams = [process.stdin, process.stdout];
const before = streams.map((stream) => stream.isTTY);

afterEach(() => {
  for (const [index, stream] of streams.entries()) stream.isTTY = before[index];
  vi.unstubAllEnvs();
});

// What doctor and init decided before canAsk: doctor asked only with both streams a terminal, no
// CI variable, no --ci or --debug, no --no-interactive, and (at its project picker and Storybook
// build question) no --yes; init asked only without --yes, with both streams a terminal and no CI.
describe('canAsk', () => {
  // Each row: flags, whether stdin and stdout are terminals, the CI variable, and the answer.
  it.each([
    ['nothing in a terminal', {}, true, true, '', true],
    ['--interactive in a terminal', { interactive: true }, true, true, '', true],
    ['--yes alone', { yes: true }, true, true, '', false],
    ['--debug alone', { debug: true }, true, true, '', false],
    ['--ci', { ci: true }, true, true, '', false],
    ['--no-interactive', { interactive: false }, true, true, '', false],
    ['CI set', {}, true, true, '1', false],
    ['stdin piped', {}, false, true, '', false],
    ['stdout piped', {}, true, false, '', false],
  ])('%s', (_name, flags, stdin, stdout, ci, expected) => {
    process.stdin.isTTY = stdin;
    process.stdout.isTTY = stdout;
    vi.stubEnv('CI', ci);

    expect(canAsk(flags)).toBe(expected);
  });
});
