/**
 * A fake `git` for the few cases real git can't produce in a temporary repository, such as an
 * older git's failures or the gpg lines a signed commit adds to `git log`. Everything else in the
 * module's tests runs real git.
 */
import { chmodSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';

import { createDirectory } from './pin/repository';

interface FakeAnswer {
  stdout?: string;
  stderr?: string;
  exitCode?: number;
  /** Read stdin and record it, for a command the CLI writes its input to. */
  readsStdin?: boolean;
}

/**
 * Put a fake `git` first on PATH for the rest of the test. It answers each command from `answers`,
 * keyed by its arguments joined with spaces, and fails any other command with exit code 2. Install
 * it inside the test: `pin/repository.ts`, which a test file using this imports, restores PATH
 * after each test.
 *
 * @param answers What git prints, and its exit code, for each command.
 *
 * @returns The calls git received, in order, with their arguments and what they read from stdin.
 */
export function fakeGit(answers: Record<string, FakeAnswer>) {
  const bin = createDirectory();
  const log = path.join(bin, 'calls.jsonl');
  writeFileSync(log, '');
  writeFileSync(
    path.join(bin, 'git.cjs'),
    `const fs = require('fs');
const answers = ${JSON.stringify(answers)};
const args = process.argv.slice(2);
const answer = answers[args.join(' ')];
const stdin = answer && answer.readsStdin ? fs.readFileSync(0, 'utf8') : undefined;
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, stdin }) + '\\n');
if (!answer) {
  process.stderr.write('fake git: unexpected command: ' + args.join(' ') + '\\n');
  process.exit(2);
}
process.stdout.write(answer.stdout || '');
process.stderr.write(answer.stderr || '');
process.exitCode = answer.exitCode || 0;
`
  );
  writeFileSync(
    path.join(bin, 'git'),
    `#!/bin/sh\nexec '${process.execPath}' '${path.join(bin, 'git.cjs')}' "$@"\n`
  );
  chmodSync(path.join(bin, 'git'), 0o755);
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
  return {
    calls: (): { args: string[]; stdin?: string }[] =>
      readFileSync(log, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line)),
  };
}
