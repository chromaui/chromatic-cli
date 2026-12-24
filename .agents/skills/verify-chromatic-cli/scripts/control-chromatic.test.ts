import { spawn, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { type AddressInfo, connect as connectSocket, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import WebSocket from 'ws';

let root: string;
let helper: string;

function git(...args: string[]) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout;
}

function helperRun(args: string[], env: Record<string, string | undefined> = {}) {
  return spawnSync('bash', [helper, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      VERIFY_ROOT: join(root, 'runs'),
      RUN_ID: 'test',
      PATH: `${join(root, 'bin')}:${process.env.PATH}`,
      ...env,
    },
  });
}

function buildRef(ref = 'HEAD') {
  return helperRun(['build-ref', 'baseline', ref]);
}

// Stands in for a built CLI run against a local index: posts one event to its DSN only when the run opts
// in with DISABLE_ERROR_MONITORING=false, as Sentry.init does for runs that aren't a customer's. It
// exits 7 when the variable is unset and 8 when it is `true`, so tests can tell the two apart.
const sentryBundle = `
const dsn = new URL('https://0123abcd@o1.ingest.us.sentry.io/42');
const disable = process.env.DISABLE_ERROR_MONITORING;
if (disable === undefined) process.exit(7);
if (disable !== 'false') process.exit(disable === 'true' ? 8 : 9);
// Never reach the real host, even when the helper regresses.
if (dsn.hostname !== '127.0.0.1') process.exit(5);
const envelope = ['{}', '{"type":"event"}', '{"exception":{"values":[{"type":"Error","value":"boom"}]}}'];
fetch(\`\${dsn.protocol}//\${dsn.host}/api\${dsn.pathname}/envelope/\`, { method: 'POST', body: envelope.join('\\n') })
  .then(() => process.exit(3));
`;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'build-ref-'));
  const scripts = join(root, '.agents/skills/verify-chromatic-cli/scripts');
  mkdirSync(scripts, { recursive: true });
  helper = join(scripts, 'control-chromatic');
  copyFileSync(new URL('./control-chromatic', import.meta.url), helper);
  copyFileSync(new URL('./sentry-sink.mjs', import.meta.url), join(scripts, 'sentry-sink.mjs'));
  copyFileSync(new URL('./sentry.sh', import.meta.url), join(scripts, 'sentry.sh'));
  copyFileSync(new URL('./node-api.cjs', import.meta.url), join(scripts, 'node-api.cjs'));
  copyFileSync(new URL('./git-info-api.cjs', import.meta.url), join(scripts, 'git-info-api.cjs'));
  copyFileSync(
    new URL('./configuration-api.cjs', import.meta.url),
    join(scripts, 'configuration-api.cjs')
  );
  copyFileSync(new URL('./share-api.cjs', import.meta.url), join(scripts, 'share-api.cjs'));
  mkdirSync(join(scripts, 'git-record'));
  copyFileSync(new URL('./git-record/git', import.meta.url), join(scripts, 'git-record/git'));
  mkdirSync(join(scripts, 'git-fail'));
  copyFileSync(new URL('./git-fail/git', import.meta.url), join(scripts, 'git-fail/git'));
  writeFileSync(join(root, 'package.json'), '{"private":true,"version":"1.0.0"}\n');
  writeFileSync(join(root, 'yarn.lock'), '# baseline\n');
  git('init', '-q');
  git('add', 'package.json', 'yarn.lock');
  git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.invalid',
    '-c',
    'commit.gpgsign=false',
    '-c',
    'core.hooksPath=/dev/null',
    'commit',
    '-qm',
    'Baseline'
  );
  mkdirSync(join(root, 'node_modules'));
  mkdirSync(join(root, 'bin'));
  // The build boundary is a stub; git comparisons and worktrees are real.
  writeFileSync(
    join(root, 'bin/yarn'),
    '#!/bin/sh\necho "$*" >> yarn-calls\n[ "$1" = install ] && mkdir -p node_modules/example\nenv | grep -E \'^(CI|SENTRY_RELEASE)=\' | sort > build-env\n[ -f no-dist ] && exit 0\nmkdir -p dist\nif [ -f bundle.cjs ]; then cp bundle.cjs dist/bin.cjs; else echo bundle > dist/bin.cjs; fi\n',
    { mode: 0o755 }
  );
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

it.each([
  ['package.json', 'staged'],
  ['yarn.lock', 'unstaged'],
  ['package.json', 'assume-unchanged'],
  ['yarn.lock', 'assume-unchanged'],
  ['package.json', 'skip-worktree'],
  ['yarn.lock', 'skip-worktree'],
])('refuses changed %s (%s) without producing a bundle', (file, mode) => {
  if (mode === 'assume-unchanged' || mode === 'skip-worktree') {
    git('update-index', `--${mode}`, file);
  }
  writeFileSync(join(root, file), file === 'package.json' ? '{"private":false}\n' : '# changed\n');
  if (mode === 'staged') git('add', file);
  const result = buildRef();
  expect(result.status).toBe(2);
  expect(result.stdout).toBe('');
  expect(result.stderr).toContain('install-published');
  expect(existsSync(join(root, 'runs/test/work/cli-baseline'))).toBe(false);
  expect(git('worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1);
});

it.each([
  { private: true, version: '1.0.1' },
  { private: true, version: '1.0.0', dependencies: { example: '2.0.0' } },
])('compares the requested ref, not HEAD (%j)', (manifest) => {
  writeFileSync(join(root, 'package.json'), `${JSON.stringify(manifest)}\n`);
  git('add', 'package.json');
  git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.invalid',
    '-c',
    'commit.gpgsign=false',
    '-c',
    'core.hooksPath=/dev/null',
    'commit',
    '-qm',
    'Change manifest'
  );
  expect(git('status', '--porcelain', '--untracked-files=no')).toBe('');
  const result = buildRef('HEAD~1');
  expect(result.status).toBe(2);
  expect(result.stdout).toBe('');
  expect(existsSync(join(root, 'runs/test/work/cli-baseline'))).toBe(false);
});

it('installs the ref its own dependencies with --install when manifests differ, and cleans them up', () => {
  writeFileSync(join(root, 'yarn.lock'), '# changed\n');
  const result = helperRun(['build-ref', 'baseline', 'HEAD', '--install']);
  expect(result.status, result.stderr).toBe(0);
  const dir = join(root, 'runs/test/work/cli-baseline');
  expect(result.stdout).toBe(`${join(dir, 'dist/bin.cjs')}\n`);
  expect(lstatSync(join(dir, 'node_modules')).isDirectory()).toBe(true);
  expect(readFileSync(join(dir, 'yarn-calls'), 'utf8')).toBe('install --immutable\nbuild\n');
  const cleanup = helperRun(['cleanup']);
  expect(cleanup.status, cleanup.stderr).toBe(0);
  expect(existsSync(dir)).toBe(false);
  expect(git('worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1);
});

// One install stops on SIGTERM (exit 124); one ignores it, so only the KILL that follows stops it
// (exit 137, which other killers such as the OOM killer also cause).
it.each([
  ['stops on SIGTERM', '', 'timed out after 0.2s (log:'],
  ['ignores SIGTERM', "trap '' TERM\n", 'was killed, or timed out after 0.2s and ignored SIGTERM'],
])(
  'stops an --install that outlasts INSTALL_TIMEOUT and %s, keeping its log',
  (_, trap, message) => {
    writeFileSync(join(root, 'yarn.lock'), '# changed\n');
    writeFileSync(join(root, 'bin/yarn'), `#!/bin/sh\n${trap}echo installing\nexec sleep 30\n`, {
      mode: 0o755,
    });
    const started = Date.now();
    const result = helperRun(['build-ref', 'baseline', 'HEAD', '--install'], {
      INSTALL_TIMEOUT: '0.2',
      INSTALL_KILL_AFTER: '0.8',
    });
    expect(Date.now() - started).toBeLessThan(20_000);
    expect(result.status).toBe(2);
    expect(result.stdout).toBe('installing\n');
    expect(result.stderr).toContain(message);
    expect(readFileSync(join(root, 'runs/test/work/install-baseline.log'), 'utf8')).toBe(
      'installing\n'
    );
  },
  30_000
);

it('prints only a usable bundle path when manifests match', () => {
  const result = buildRef();
  expect(result.status, result.stderr).toBe(0);
  const bundle = join(root, 'runs/test/work/cli-baseline/dist/bin.cjs');
  expect(result.stdout).toBe(`${bundle}\n`);
  expect(existsSync(bundle)).toBe(true);
});

it('points a --sentry build of the working tree at the sink and records its events', () => {
  writeFileSync(join(root, 'bundle.cjs'), sentryBundle);
  const build = helperRun(['build-ref', 'sentry', 'WORKTREE', '--sentry']);
  expect(build.status, build.stderr).toBe(0);
  // Built like the release scripts: a release, named after this run.
  expect(readFileSync(join(root, 'runs/test/work/cli-sentry/build-env'), 'utf8')).toBe(
    'CI=1\nSENTRY_RELEASE=verify-test\n'
  );
  const bundle = build.stdout.trim();
  expect(readFileSync(bundle, 'utf8')).not.toContain('sentry.io');

  // The shell may turn Sentry off; a Sentry build must still report to the sink.
  const drive = helperRun(['run', 'sentry-drive', '--cli', bundle], {
    DISABLE_ERROR_MONITORING: 'true',
  });
  expect(drive.status, drive.stderr).toBe(0);
  expect(readFileSync(join(root, 'runs/test/evidence/sentry-drive/exit_code'), 'utf8')).toBe('3\n');
  const items = readFileSync(join(root, 'runs/test/evidence/sentry-drive/sentry.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  expect(items).toEqual([
    expect.objectContaining({
      type: 'event',
      payload: { exception: { values: [{ type: 'Error', value: 'boom' }] } },
    }),
  ]);
  expect(drive.stdout).toContain('-- sentry: 1 events');
});

it("drives a --sentry-dev build with the bundle's own default when asked", () => {
  writeFileSync(join(root, 'bundle.cjs'), sentryBundle);
  const build = helperRun(['build-ref', 'dev', 'WORKTREE', '--sentry-dev'], {
    SENTRY_RELEASE: '1.2.3',
  });
  expect(build.status, build.stderr).toBe(0);
  // Built like this repo's CI: CI set and no release, even when the shell has one.
  expect(readFileSync(join(root, 'runs/test/work/cli-dev/build-env'), 'utf8')).toBe('CI=1\n');

  // The shell's safety setting must not decide the default: the bundle sees the variable unset.
  const drive = helperRun(['run', 'dev-drive', '--sentry-default', '--cli', build.stdout.trim()], {
    DISABLE_ERROR_MONITORING: 'true',
  });
  expect(drive.status, drive.stderr).toBe(0);
  expect(readFileSync(join(root, 'runs/test/evidence/dev-drive/exit_code'), 'utf8')).toBe('7\n');
  expect(drive.stdout).toContain('-- sentry: 0 events');
});

it('turns Sentry off for bundles that still have the real DSN', () => {
  writeFileSync(join(root, 'bundle.cjs'), sentryBundle);
  const build = helperRun(['build-ref', 'plain', 'WORKTREE']);
  expect(build.status, build.stderr).toBe(0);
  const drive = helperRun(['run', 'plain-drive', '--cli', build.stdout.trim()], {
    DISABLE_ERROR_MONITORING: undefined,
  });
  expect(drive.status, drive.stderr).toBe(0);
  expect(readFileSync(join(root, 'runs/test/evidence/plain-drive/exit_code'), 'utf8')).toBe('8\n');
  expect(existsSync(join(root, 'runs/test/evidence/plain-drive/sentry.jsonl'))).toBe(false);
});

it('refuses a --sentry build that still names the ingest host after the rewrite', () => {
  // The rewrite only matches a DSN with a key, so this ingest URL survives it.
  writeFileSync(
    join(root, 'bundle.cjs'),
    `${sentryBundle}\nconst other = 'https://o1.ingest.us.sentry.io/42';\n`
  );
  const build = helperRun(['build-ref', 'leaky', 'WORKTREE', '--sentry']);
  expect(build.status).toBe(2);
  expect(build.stdout).toBe('');
  expect(build.stderr).toContain('refusing to use this build');
});

it('passes --action inputs as INPUT_ variables, redacts the tokens in command.txt, and writes outputs.json', () => {
  const build = helperRun(['build-ref', 'action', 'WORKTREE']);
  expect(build.status, build.stderr).toBe(0);
  const bundle = build.stdout.trim();
  // Stands in for action/register.cjs beside the CLI bundle: records the inputs it was given, and sets
  // two outputs the way @actions/core's setOutput writes them to GITHUB_OUTPUT.
  mkdirSync(join(bundle, '../../action'));
  writeFileSync(
    join(bundle, '../../action/register.cjs'),
    `const fs = require('fs');
fs.writeFileSync('inputs.json', JSON.stringify(Object.fromEntries(Object.entries(process.env).filter(([k]) => k.includes('INPUT_') || ['GITHUB_ACTIONS', 'CI', 'CHROMATIC_SHA', 'CHROMATIC_PULL_REQUEST_SHA', 'CHROMATIC_SHA_OTHER', 'GITHUB_HEAD_REF', 'GITHUB_BASE_REF'].includes(k)))));
fs.appendFileSync(process.env.GITHUB_OUTPUT, 'code<<ghadelimiter_1\\n0\\nghadelimiter_1\\nnotes<<ghadelimiter_2\\nfirst\\nghadelimiter_1\\nghadelimiter_2\\n');`
  );
  const drive = helperRun(
    [
      'run',
      'action-drive',
      '--cli',
      bundle,
      '--action',
      '--cwd',
      root,
      '--',
      'projectToken=chpt_secret',
      'TOKEN=ghp_secret',
      'skip=true',
    ],
    // CI runners already set CI and GITHUB_ACTIONS, so the helper must be what sets them here.
    {
      INPUT_STALE: 'from-the-shell',
      // Left over in the shell, these would replace HEAD or make the push a pull request.
      CHROMATIC_SHA: 'stale',
      CHROMATIC_PULL_REQUEST_SHA: 'stale',
      GITHUB_HEAD_REF: 'stale',
      GITHUB_BASE_REF: 'stale',
      // Only those exact names are cleared.
      CHROMATIC_SHA_OTHER: 'kept',
      MY_INPUT_X: 'kept',
      CI: undefined,
      GITHUB_ACTIONS: undefined,
    }
  );
  expect(drive.status, drive.stderr).toBe(0);
  expect(JSON.parse(readFileSync(join(root, 'inputs.json'), 'utf8'))).toEqual({
    INPUT_PROJECTTOKEN: 'chpt_secret',
    INPUT_TOKEN: 'ghp_secret',
    INPUT_SKIP: 'true',
    GITHUB_ACTIONS: 'true',
    CI: 'true',
    CHROMATIC_SHA_OTHER: 'kept',
    MY_INPUT_X: 'kept',
  });
  const command = readFileSync(join(root, 'runs/test/evidence/action-drive/command.txt'), 'utf8');
  expect(command).toContain('projectToken=REDACTED TOKEN=REDACTED skip=true');
  expect(command).not.toMatch(/chpt_secret|ghp_secret/);
  // A value ends only at its own delimiter, so another output's delimiter inside it stays part of it.
  expect(
    JSON.parse(readFileSync(join(root, 'runs/test/evidence/action-drive/outputs.json'), 'utf8'))
  ).toEqual({ code: '0', notes: 'first\nghadelimiter_1' });

  // A drive refused for a bad input leaves none of the earlier drive's result under the same label.
  const refused = helperRun([
    'run',
    'action-drive',
    '--cli',
    bundle,
    '--action',
    '--cwd',
    root,
    '--',
    'no-equals',
  ]);
  expect(refused.status).toBe(2);
  for (const file of ['exit_code', 'stdout.txt', 'github_output', 'outputs.json']) {
    expect(existsSync(join(root, 'runs/test/evidence/action-drive', file)), file).toBe(false);
  }
});

it('sends an empty push payload with --action --empty-push, as act does without an event file', () => {
  const build = helperRun(['build-ref', 'empty-push', 'WORKTREE']);
  expect(build.status, build.stderr).toBe(0);
  const bundle = build.stdout.trim();
  // Stands in for action/register.cjs: records the event and the ref it was given.
  mkdirSync(join(bundle, '../../action'));
  writeFileSync(
    join(bundle, '../../action/register.cjs'),
    `const fs = require('fs');
fs.writeFileSync('event.json', JSON.stringify({ event: JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')), ref: process.env.GITHUB_REF }));`
  );
  const run = (...options: string[]) =>
    helperRun(['run', 'empty-push', '--cli', bundle, ...options, '--cwd', root, '--', 'skip=true']);
  // Not master, so the ref can only be the one act guesses, never the checkout's own.
  git('switch', '-q', '-c', 'my-feature');

  expect(run('--action', '--empty-push').status).toBe(0);
  expect(JSON.parse(readFileSync(join(root, 'event.json'), 'utf8'))).toEqual({
    event: {},
    ref: 'refs/heads/master',
  });

  const refused = run('--empty-push');
  expect(refused.status).toBe(2);
  expect(refused.stderr).toContain('--empty-push needs --action');
});

it('runs the Action for a merge queue with --action --merge-queue', () => {
  const build = helperRun(['build-ref', 'merge-queue', 'WORKTREE']);
  expect(build.status, build.stderr).toBe(0);
  const bundle = build.stdout.trim();
  // Stands in for action/register.cjs: records the event it was given.
  mkdirSync(join(bundle, '../../action'));
  writeFileSync(
    join(bundle, '../../action/register.cjs'),
    `const fs = require('fs');
fs.writeFileSync('event.json', JSON.stringify({ name: process.env.GITHUB_EVENT_NAME, event: JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')), ref: process.env.GITHUB_REF }));`
  );
  const run = (...options: string[]) =>
    helperRun([
      'run',
      'merge-queue',
      '--cli',
      bundle,
      ...options,
      '--cwd',
      root,
      '--',
      'skip=true',
    ]);
  const sha = git('rev-parse', 'HEAD').trim();
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD').trim();
  const ref = `refs/heads/gh-readonly-queue/${branch}/pr-1-${sha}`;

  expect(run('--action', '--merge-queue').status).toBe(0);
  expect(JSON.parse(readFileSync(join(root, 'event.json'), 'utf8'))).toEqual({
    name: 'merge_group',
    event: {
      merge_group: { head_sha: sha, head_ref: ref },
      repository: { full_name: 'my-org/my-app' },
    },
    ref,
  });

  expect(run('--merge-queue').stderr).toContain('--merge-queue needs --action');
  const both = run('--action', '--merge-queue', '--empty-push');
  expect(both.status).toBe(2);
  expect(both.stderr).toContain('run takes one of --empty-push, --merge-queue and --event');
});

it('runs the Action for any event with --action --event and a payload file', () => {
  const build = helperRun(['build-ref', 'event', 'WORKTREE']);
  expect(build.status, build.stderr).toBe(0);
  const bundle = build.stdout.trim();
  // Stands in for action/register.cjs: records the event it was given.
  mkdirSync(join(bundle, '../../action'));
  writeFileSync(
    join(bundle, '../../action/register.cjs'),
    `const fs = require('fs');
fs.writeFileSync('event.json', JSON.stringify({ name: process.env.GITHUB_EVENT_NAME, event: JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')), sha: process.env.GITHUB_SHA, ref: process.env.GITHUB_REF }));`
  );
  const payload = { release: { target_commitish: 'my-release' } };
  writeFileSync(join(root, 'payload.json'), JSON.stringify(payload));
  writeFileSync(join(root, 'array.json'), '[]');
  writeFileSync(join(root, 'two.json'), '{}\n{}\n');
  const run = (...options: string[]) =>
    helperRun(['run', 'event', '--cli', bundle, ...options, '--cwd', root, '--', 'skip=true']);
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD').trim();

  expect(run('--action', '--event', 'release', join(root, 'payload.json')).status).toBe(0);
  expect(JSON.parse(readFileSync(join(root, 'event.json'), 'utf8'))).toEqual({
    name: 'release',
    event: payload,
    sha: git('rev-parse', 'HEAD').trim(),
    ref: `refs/heads/${branch}`,
  });
  // A payload from this label's own evidence, which the drive clears before it starts, still arrives.
  const ownEvidence = join(root, 'runs/test/evidence/event/github-event.json');
  expect(existsSync(ownEvidence)).toBe(true);
  rmSync(join(root, 'event.json'));
  const rerun = run('--action', '--event', 'release', ownEvidence);
  expect(rerun.status, rerun.stdout + rerun.stderr).toBe(0);
  expect(JSON.parse(readFileSync(join(root, 'event.json'), 'utf8')).event).toEqual(payload);

  const refusals: [string[], string][] = [
    [['--event', 'release', join(root, 'payload.json')], '--event needs --action'],
    [['--action', '--event', '', join(root, 'payload.json')], 'takes a GitHub event name'],
    [
      ['--action', '--event', 'release', join(root, 'two.json')],
      'needs a file holding one JSON object',
    ],
    [
      ['--action', '--event', 'release', join(root, 'array.json')],
      'needs a file holding one JSON object',
    ],
    [
      ['--action', '--event', 'release', join(root, 'missing.json')],
      'needs a file holding one JSON object',
    ],
    [['--action', '--event', 'Release!', join(root, 'payload.json')], 'takes a GitHub event name'],
    [
      ['--action', '--merge-queue', '--event', 'release', join(root, 'payload.json')],
      'run takes one of --empty-push, --merge-queue and --event',
    ],
  ];
  for (const [options, message] of refusals) {
    const refused = run(...options);
    expect(refused.status, options.join(' ')).toBe(2);
    expect(refused.stderr).toContain(message);
  }
});

it('drives run() from the node.cjs beside the bundle with --node and keeps tokens out of its evidence', () => {
  const build = helperRun(['build-ref', 'node', 'WORKTREE']);
  expect(build.status, build.stderr).toBe(0);
  const bundle = build.stdout.trim();
  // Stands in for dist/node.cjs: reports the project token's length, so forwarding is checked without the value.
  // It also prints and returns every argument, and the argv tokens as the CLI parses them, as the CLI prints a token
  // it rejects, so each one reaches the evidence.
  writeFileSync(
    join(bundle, '../node.cjs'),
    `exports.run = async ({ flags, argv, options }) => {
      console.log(\`Invalid --project-token '\${JSON.stringify({ flags, argv, options })}'\`);
      console.error(JSON.stringify(argv.map((arg) => typeof arg === 'string' ? arg.replace(/^(-t=?|--project-token=|--projectToken=)/, '') : arg)));
      const runtime = {};
      options.experimental_onTaskStart({ task: 'gitInfo', runtime, git: {} });
      runtime.forceRebuild = true;
      options.experimental_onTaskComplete({ task: 'gitInfo', runtime, git: { matchesBranch: (glob) => glob === true || glob === 'main' } });
      options.experimental_onTaskError({ task: 'initialize', userError: true, exitCode: 255 }, {
        formattedError: 'Remove the flag',
        originalError: Object.assign(new Error('Remove the flag'), { name: 'TaskFailure', userError: true, exitCode: 255 }),
      });
      return { code: 255, tokenLength: options.projectToken.length, flagTokens: flags.projectToken.length, argvLength: argv.length, nodePath: process.env.NODE_PATH, received: { flags, argv, options } };
    };`
  );
  const secrets = [
    'chpt_flag_secret',
    'chpt_array_secret',
    'chpt_options_secret',
    'user_secret',
    'chpt_options_env_secret',
    'argv_space_secret',
    'argv_eq_secret',
    'argv_glued_secret',
    'argv_object_secret',
    'argv_camel_space_secret',
    'argv_camel_eq_secret',
    'argv_short_eq_secret',
  ];
  const drive = helperRun(
    [
      'run',
      'node-drive',
      '--cli',
      bundle,
      '--node',
      '--cwd',
      root,
      '--',
      'flags={"vitest":true,"projectToken":["chpt_flag_secret","chpt_array_secret"]}',
      'options={"projectToken":"chpt_options_secret","userToken":"user_secret","env":{"CHROMATIC_PROJECT_TOKEN":"chpt_options_env_secret"}}',
      'argv=["-t", "argv_space_secret", "--project-token=argv_eq_secret", "-targv_glued_secret", {"userToken": "argv_object_secret"}, "--projectToken", "argv_camel_space_secret", "--projectToken=argv_camel_eq_secret", "-t=argv_short_eq_secret"]',
      'globs=["main","release/*",true,false]',
    ],
    { VERIFY_ROOT: join(root, 'verify "runs') }
  );
  expect(drive.status, drive.stderr).toBe(0);
  const evidence = join(root, 'verify "runs/test/evidence/node-drive');
  // The report names the record by its path, whose quote must not end up in jq's program.
  expect(drive.stdout).toContain(
    `run() returned code 255, 1 experimental_onTaskError calls  (record: ${join(evidence, 'node-api.json')})`
  );
  // run() resolving is a clean exit of the caller's process, whatever code it resolved with.
  expect(readFileSync(join(evidence, 'exit_code'), 'utf8')).toBe('0\n');
  const record = JSON.parse(readFileSync(join(evidence, 'node-api.json'), 'utf8'));
  expect(record).toMatchObject({
    returned: true,
    code: 255,
    // An E2E drive gets the project's node_modules, as `run -- --vitest` does.
    output: {
      code: 255,
      tokenLength: 'chpt_options_secret'.length,
      flagTokens: 2,
      argvLength: 9,
      nodePath: join(root, 'node_modules'),
    },
  });
  expect(record.onTaskError).toEqual([
    {
      task: 'initialize',
      userError: true,
      exitCode: 255,
      originalError: [
        { name: 'TaskFailure', message: 'Remove the flag', exitCode: 255, userError: true },
      ],
      formattedError: 'Remove the flag',
    },
  ]);
  // A callback's context is recorded with what its branch matcher answers once it has one.
  expect(record.onTask).toEqual([
    { callback: 'start', task: 'gitInfo', runtime: {}, matchesBranch: 'undefined' },
    {
      callback: 'complete',
      task: 'gitInfo',
      runtime: { forceRebuild: true },
      matchesBranch: 'function',
      matches: [
        ['main', true],
        ['release/*', false],
        [true, true],
        [false, false],
      ],
    },
  ]);
  expect(drive.stdout).toContain(
    '   completed gitInfo: runtime {"forceRebuild":true}, git.matchesBranch function [["main",true],["release/*",false],[true,true],[false,false]]'
  );
  const command = readFileSync(join(evidence, 'command.txt'), 'utf8');
  const files = ['command.txt', 'stdout.txt', 'stderr.txt', 'node-api.json'].map((file) =>
    readFileSync(join(evidence, file), 'utf8')
  );
  // The stand-in did print the tokens, so each one was replaced in what it printed and returned.
  expect(files[1]).toContain('"projectToken":["REDACTED","REDACTED"]');
  expect(record.output.received.options.env).toEqual({ CHROMATIC_PROJECT_TOKEN: 'REDACTED' });
  for (const secret of secrets) expect(files.join('') + drive.stdout).not.toContain(secret);
  // Replaying the recorded command, in a run dir whose path has a space and a quote, calls run() again.
  rmSync(join(evidence, 'node-api.json'));
  const replay = spawnSync('bash', ['-c', command.match(/^command[^:]*: (.*)$/m)![1]], {
    cwd: root,
  });
  expect(replay.status, String(replay.stderr)).toBe(0);
  expect(JSON.parse(readFileSync(join(evidence, 'node-api.json'), 'utf8'))).toMatchObject({
    returned: true,
    code: 255,
  });
  // command.txt quotes each argument as bash's printf %q does.
  expect(command).toContain(
    String.raw`argv=\[\"-t\"\,\"REDACTED\"\,\"--project-token=REDACTED\"\,\"-tREDACTED\"\,\{\"userToken\":\"REDACTED\"\}\,\"--projectToken\"\,\"REDACTED\"\,\"--projectToken=REDACTED\"\,\"-tREDACTED\"\]`
  );
});

it('keeps the run() caller alive for wait= after run() settles, so status-index logs what it sends later', async () => {
  const build = helperRun(['build-ref', 'node', 'WORKTREE']);
  expect(build.status, build.stderr).toBe(0);
  const bundle = build.stdout.trim();
  const requests = join(root, 'requests.log');
  const index = spawn('node', [
    fileURLToPath(new URL('status-index.mjs', import.meta.url)),
    '0',
    requests,
  ]);
  try {
    const port = await new Promise<string>((resolve, reject) => {
      index.stdout.on('data', (chunk) => {
        const match = /listening on 127\.0\.0\.1:(\d+)/.exec(String(chunk));
        if (match) resolve(match[1]);
      });
      index.on('exit', (code) => reject(new Error(`status-index exited with ${code}`)));
    });
    // Stands in for dist/node.cjs: returns, then sends a query 300 ms later, as a retry still pending would.
    writeFileSync(
      join(bundle, '../node.cjs'),
      `exports.run = async () => {
        setTimeout(() => fetch('http://127.0.0.1:${port}/503', { method: 'POST', body: JSON.stringify({ query: 'mutation LateMutation { x }' }) }), 300);
        return { code: 201 };
      };`
    );
    const drive = (label: string, ...inputs: string[]) =>
      helperRun([
        'run',
        label,
        '--cli',
        bundle,
        '--node',
        '--cwd',
        root,
        '--',
        'flags={}',
        ...inputs,
      ]);

    // Without wait=, the drive exits as run() settles, before the late query.
    const quick = drive('no-wait');
    expect(quick.status, quick.stderr).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(readFileSync(requests, 'utf8')).toBe('');

    const waited = drive('wait', 'wait=800');
    expect(waited.status, waited.stderr).toBe(0);
    const record = JSON.parse(
      readFileSync(join(root, 'runs/test/evidence/wait/node-api.json'), 'utf8')
    );
    expect(record).toMatchObject({ returned: true, code: 201 });
    const [at, status, operation] = readFileSync(requests, 'utf8').trim().split(' ');
    expect([status, operation]).toEqual(['503', 'LateMutation']);
    expect(Number(at)).toBeGreaterThan(record.settledAt);
  } finally {
    index.kill();
  }
});

it('drives runAll() with context= on top of the initial context run() builds', () => {
  const build = helperRun(['build-ref', 'node', 'WORKTREE']);
  expect(build.status, build.stderr).toBe(0);
  const bundle = build.stdout.trim();
  // Stands in for dist/node.cjs: run() rejects the options it is given and hands over its initial context,
  // and runAll() encodes what it received in the exit code it leaves on the context.
  writeFileSync(
    join(bundle, '../node.cjs'),
    `exports.createLogger = () => ({});
    exports.run = async ({ options }) => {
      options.experimental_onTaskError({ env: { FROM_RUN: 1 }, pkg: {}, sessionId: 's' }, {});
      return { code: 254 };
    };
    exports.runAll = async (ctx) => {
      ctx.exitCode = 100 * ctx.env.FROM_RUN + 10 * ctx.runtimeErrors.length + ctx.projectToken.length;
    };`
  );
  const drive = helperRun([
    'run',
    'node-run-all',
    '--cli',
    bundle,
    '--node',
    '--cwd',
    root,
    '--',
    'context={"runtimeErrors":[{"message":"a"},{"message":"b"}],"projectToken":"chpt_ctx","argv":["-t","chpt_argv_a","--project-token=chpt_argv_b","-tchpt_argv_c"]}',
  ]);
  expect(drive.status, drive.stderr).toBe(0);
  expect(drive.stdout).toContain('runAll() returned code 128');
  const evidence = join(root, 'runs/test/evidence/node-run-all');
  expect(JSON.parse(readFileSync(join(evidence, 'node-api.json'), 'utf8'))).toMatchObject({
    entry: 'runAll',
    code: 128,
  });
  const command = readFileSync(join(evidence, 'command.txt'), 'utf8');
  expect(command).toContain('(runAll() via node-api.cjs)');
  for (const secret of ['chpt_ctx', 'chpt_argv_a', 'chpt_argv_b', 'chpt_argv_c']) {
    expect(command + drive.stdout).not.toContain(secret);
  }
});

it('drives getGitInfo() from the node.cjs beside the bundle with --git-info', () => {
  const build = helperRun(['build-ref', 'git-info', 'WORKTREE']);
  expect(build.status, build.stderr).toBe(0);
  const bundle = build.stdout.trim();
  // Stands in for dist/node.cjs: echoes the options it got and logs at two levels, then fails without any.
  writeFileSync(
    join(bundle, '../node.cjs'),
    `exports.getGitInfo = async ({ log, options }) => {
      log.debug('Failed to retrieve Git repository slug', new Error('no origin'));
      log.warn('Failed to retrieve uncommitted files hash', new Error('hash failed'));
      if (!options) throw new Error('not a git repository');
      return { branch: 'main', commit: 'abc', gitTimeout: options.gitTimeout };
    };`
  );
  // A quote in the run dir's path must not end up in the report's jq program.
  const env = { VERIFY_ROOT: join(root, 'verify "runs') };
  const evidence = (label: string, file: string) =>
    readFileSync(join(env.VERIFY_ROOT, 'test/evidence', label, file), 'utf8');

  const resolved = helperRun(
    ['run', 'git-info', '--cli', bundle, '--git-info', '--', 'options={"gitTimeout":50}'],
    env
  );
  expect(resolved.status, resolved.stderr).toBe(0);
  expect(resolved.stdout).toContain(
    `getGitInfo() resolved with branch "main", commit "abc", 2 log lines (1 above debug)  (record: ${join(env.VERIFY_ROOT, 'test/evidence/git-info/git-info.json')})`
  );
  expect(evidence('git-info', 'exit_code')).toBe('0\n');
  expect(JSON.parse(evidence('git-info', 'git-info.json'))).toEqual({
    returned: true,
    result: { branch: 'main', commit: 'abc', gitTimeout: 50 },
    log: [
      { level: 'debug', message: 'Failed to retrieve Git repository slug Error: no origin' },
      { level: 'warn', message: 'Failed to retrieve uncommitted files hash Error: hash failed' },
    ],
  });

  const rejected = helperRun(['run', 'git-info-fail', '--cli', bundle, '--git-info'], env);
  expect(rejected.stdout).toContain('getGitInfo() rejected with Error: not a git repository');
  expect(evidence('git-info-fail', 'exit_code')).toBe('1\n');
});

it('drives getConfiguration() from the node.cjs beside the bundle in --cwd with --configuration', () => {
  const build = helperRun(['build-ref', 'configuration', 'WORKTREE']);
  expect(build.status, build.stderr).toBe(0);
  const bundle = build.stdout.trim();
  // Stands in for dist/node.cjs: reads the file it's given, or chromatic.config.json in its working directory,
  // and keeps an undefined key, which JSON would drop.
  writeFileSync(
    join(bundle, '../node.cjs'),
    `exports.getConfiguration = async (configFile = 'chromatic.config.json') => {
      const config = JSON.parse(require('node:fs').readFileSync(configFile, 'utf8'));
      return { configFile, ...config, fileHashing: undefined };
    };`
  );
  const project = join(root, 'project');
  mkdirSync(project);
  writeFileSync(
    join(project, 'chromatic.config.json'),
    '{"zip":true,"projectToken":"chpt_secret"}'
  );
  writeFileSync(join(project, 'other.json'), '{"zip":false}');
  const evidence = (label: string) =>
    JSON.parse(readFileSync(join(root, 'runs/test/evidence', label, 'configuration.json'), 'utf8'));

  const found = helperRun(['run', 'config', '--cli', bundle, '--configuration', '--cwd', project]);
  expect(found.status, found.stderr).toBe(0);
  expect(found.stdout).toContain(
    'getConfiguration() resolved with keys ["configFile","zip","projectToken","fileHashing"]'
  );
  expect(evidence('config')).toEqual({
    returned: true,
    result: { configFile: 'chromatic.config.json', zip: true, projectToken: 'REDACTED' },
    keys: ['configFile', 'zip', 'projectToken', 'fileHashing'],
  });

  helperRun([
    'run',
    'config-named',
    '--cli',
    bundle,
    '--configuration',
    '--cwd',
    project,
    '--',
    'configFile=other.json',
  ]);
  expect(evidence('config-named').result).toEqual({ configFile: 'other.json', zip: false });

  const missing = helperRun([
    'run',
    'config-missing',
    '--cli',
    bundle,
    '--configuration',
    '--cwd',
    root,
  ]);
  expect(missing.stdout).toContain('getConfiguration() rejected with Error: ENOENT');
  expect(readFileSync(join(root, 'runs/test/evidence/config-missing/exit_code'), 'utf8')).toBe(
    '1\n'
  );
});

it('records every git call of a --record-git drive and runs the git the caller would', () => {
  const build = helperRun(['build-ref', 'git', 'WORKTREE']);
  expect(build.status, build.stderr).toBe(0);
  const bundle = build.stdout.trim();
  // Several lines, as the revisions the CLI hands `git rev-list --stdin` are, so a recorder that keeps only one fails.
  const piped = 'one\ntwo\n';
  // Stands in for a CLI that pipes input into git and reads a failing git's exit code, from two directories.
  writeFileSync(
    bundle,
    `const { spawnSync } = require('node:child_process');
    const hash = spawnSync('git', ['hash-object', '--stdin'], { input: ${JSON.stringify(piped)}, encoding: 'utf8' });
    const missing = spawnSync('git', ['rev-parse', '--verify', '-q', 'no such ref'], { cwd: 'sub' });
    console.log(hash.stdout.trim(), missing.status);`
  );
  mkdirSync(join(root, 'sub'));
  // A git the caller put first on PATH, as node-api.md's timeout journey does, is the one that runs.
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(
    join(root, 'bin/git'),
    `#!/bin/sh\necho "$@" >> "${join(root, 'caller-git')}"\nexec ${realGit} "$@"\n`,
    { mode: 0o755 }
  );
  const expectedHash = spawnSync('git', ['hash-object', '--stdin'], {
    input: piped,
    encoding: 'utf8',
  }).stdout.trim();

  const drive = helperRun(['run', 'git-record', '--cli', bundle, '--record-git']);
  expect(drive.stdout).toContain('-- git calls: 2 recorded in');
  const evidence = join(root, 'runs/test/evidence/git-record');
  expect(readFileSync(join(evidence, 'stdout.txt'), 'utf8')).toBe(`${expectedHash} 1\n`);
  const calls = readFileSync(join(evidence, 'git.jsonl'), 'utf8').trim().split('\n');
  expect(calls.map((line) => JSON.parse(line))).toEqual([
    // A `--stdin` call's input is recorded too, and git still reads all of it.
    { cwd: realpathSync(root), argv: ['hash-object', '--stdin'], stdin: piped },
    { cwd: realpathSync(join(root, 'sub')), argv: ['rev-parse', '--verify', '-q', 'no such ref'] },
  ]);
  expect(readFileSync(join(root, 'caller-git'), 'utf8')).toBe(
    'hash-object --stdin\nrev-parse --verify -q no such ref\n'
  );

  // A git found through a relative PATH entry still runs once the drive changes into --cwd.
  mkdirSync(join(root, 'sub/sub'));
  const relative = helperRun(
    ['run', 'git-record-relative', '--cli', bundle, '--record-git', '--cwd', join(root, 'sub')],
    { PATH: `bin:${process.env.PATH}` }
  );
  expect(relative.stdout).toContain('-- git calls: 2 recorded in');
  expect(
    readFileSync(join(root, 'runs/test/evidence/git-record-relative/stdout.txt'), 'utf8')
  ).toBe(`${expectedHash} 1\n`);

  // Large --stdin records from git calls running at once stay whole lines, one per call, rather than interleaving.
  writeFileSync(
    bundle,
    `const { spawn } = require('node:child_process');
    const calls = [0, 1, 2, 3].map((index) => new Promise((resolve) => {
      // A child that hangs is killed and closes with a null code, which fails the assertion instead of the worker.
      const child = spawn('git', ['hash-object', '--stdin'], { stdio: ['pipe', 'ignore', 'inherit'], timeout: 60_000 });
      child.on('close', resolve);
      child.stdin.end(String(index).repeat(2_500_000));
    }));
    Promise.all(calls).then((codes) => console.log(codes.join(' ')));`
  );
  const parallel = helperRun(['run', 'git-record-parallel', '--cli', bundle, '--record-git']);
  expect(parallel.stdout).toContain('-- git calls: 4 recorded in');
  const parallelEvidence = join(root, 'runs/test/evidence/git-record-parallel');
  expect(readFileSync(join(parallelEvidence, 'stdout.txt'), 'utf8')).toBe('0 0 0 0\n');
  const records = readFileSync(join(parallelEvidence, 'git.jsonl'), 'utf8').trim().split('\n');
  expect(records.map((line) => JSON.parse(line).stdin).sort()).toEqual(
    [0, 1, 2, 3].map((index) => String(index).repeat(2_500_000))
  );

  // A call the wrapper can't record fails instead of running git, and the drive reports its record incomplete
  // rather than a count that misses the call. Here the record becomes a directory and the evidence directory is
  // read-only only while git runs, so nothing the wrapper could write there would outlast the drive.
  writeFileSync(
    bundle,
    `const { chmodSync, mkdirSync, rmSync } = require('node:fs');
    const { dirname } = require('node:path');
    const { spawnSync } = require('node:child_process');
    rmSync(process.env.VCC_GIT_RECORD);
    mkdirSync(process.env.VCC_GIT_RECORD);
    chmodSync(dirname(process.env.VCC_GIT_RECORD), 0o555);
    const lost = spawnSync('git', ['hash-object', '--stdin'], { input: 'piped', encoding: 'utf8' });
    chmodSync(dirname(process.env.VCC_GIT_RECORD), 0o755);
    console.log(lost.status, JSON.stringify(lost.stdout));`
  );
  const unrecorded = helperRun(['run', 'git-record-lost', '--cli', bundle, '--record-git']);
  expect(unrecorded.stdout).toContain('-- git calls: INCOMPLETE, a git call could not be recorded');
  expect(unrecorded.stdout).not.toContain('recorded in');
  expect(readFileSync(join(root, 'runs/test/evidence/git-record-lost/stdout.txt'), 'utf8')).toBe(
    '1 ""\n'
  );

  // A record another call's append tore, which a short write allows, marks the drive incomplete rather than counted.
  writeFileSync(
    bundle,
    `const { appendFileSync } = require('node:fs');
    const { spawnSync } = require('node:child_process');
    appendFileSync(process.env.VCC_GIT_RECORD, '{"cwd": "/torn", "argv": [');
    console.log(spawnSync('git', ['--version'], { timeout: 60_000 }).status);`
  );
  const torn = helperRun(['run', 'git-record-torn', '--cli', bundle, '--record-git']);
  expect(torn.stdout).toContain('-- git calls: INCOMPLETE, a git call could not be recorded whole');
  expect(torn.stdout).not.toContain('recorded in');
  // The call itself still ran git and succeeded; only the record is torn.
  expect(readFileSync(join(root, 'runs/test/evidence/git-record-torn/stdout.txt'), 'utf8')).toBe(
    '0\n'
  );

  // Without the wrapper, the drive would record nothing, so it refuses to run at all.
  rmSync(join(root, '.agents/skills/verify-chromatic-cli/scripts/git-record/git'));
  const refused = helperRun(['run', 'git-record-missing', '--cli', bundle, '--record-git']);
  expect(refused.status).toBe(2);
  expect(refused.stderr).toContain('git-record/git is missing or not executable');
  expect(existsSync(join(root, 'runs/test/evidence/git-record-missing/exit_code'))).toBe(false);
});

it('fails only the git calls a --fail-git prefix names and runs the rest, recorded with --record-git', () => {
  const build = helperRun(['build-ref', 'fail-git', 'WORKTREE']);
  expect(build.status, build.stderr).toBe(0);
  const bundle = build.stdout.trim();
  // Stands in for a CLI that runs git with and without git's own options first, and prints what each call returned.
  writeFileSync(
    bundle,
    `const { spawnSync } = require('node:child_process');
    for (const args of [
      ['-c', 'core.quotePath=false', 'diff', '--name-only', '--cached'],
      ['-C', '.', 'diff', '--name-only'],
      ['diff', '--name-status', '--cached'],
      ['rev-parse', '--is-inside-work-tree'],
      ['hash-object', '--stdin'],
      ['rev-parse', '--verify', 'HEAD:no-such-path'],
    ]) {
      const call = spawnSync('git', args, { input: 'piped', encoding: 'utf8' });
      console.log(JSON.stringify([call.status, call.stdout.trim(), call.stderr.trim()]));
    }`
  );
  const evidence = (label: string, file: string) =>
    readFileSync(join(root, 'runs/test/evidence', label, file), 'utf8');
  const results = (label: string) =>
    evidence(label, 'stdout.txt')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));

  const drive = helperRun([
    'run',
    'fail-git',
    '--cli',
    bundle,
    '--record-git',
    '--fail-git',
    'diff --name-only',
    '--fail-git-exit',
    '7',
    '--fail-git-stderr',
    'fatal: boom',
  ]);
  expect(drive.status, drive.stderr).toBe(0);
  expect(drive.stdout).toContain(
    "-- fail-git: failed 2 git call(s) starting with 'diff --name-only' with exit 7"
  );
  const pipedHash = spawnSync('git', ['hash-object', '--stdin'], {
    input: 'piped',
    encoding: 'utf8',
  });
  // A call that doesn't match runs git with the caller's stdin, and git's own failure reaches the caller.
  expect(results('fail-git')).toEqual([
    [7, '', 'fatal: boom'],
    [7, '', 'fatal: boom'],
    [0, '', ''],
    [0, 'true', ''],
    [0, pipedHash.stdout.trim(), ''],
    [128, '', expect.stringContaining('Needed a single revision')],
  ]);
  // The evidence names every setting that changes what the CLI sees, so the drive can be replayed.
  expect(evidence('fail-git', 'command.txt')).toContain(
    String.raw`(git calls starting with diff\ --name-only fail with exit 7 and stderr fatal:\ boom)`
  );
  expect(evidence('fail-git', 'git-failed.txt')).toBe(
    'git -c core.quotePath=false diff --name-only --cached\ngit -C . diff --name-only\n'
  );
  // The recorder runs the failing git, so the calls it fails are recorded with the rest.
  expect(evidence('fail-git', 'git.jsonl').trim().split('\n')).toHaveLength(6);

  const defaults = helperRun([
    'run',
    'fail-git-default',
    '--cli',
    bundle,
    '--fail-git',
    'rev-parse --is-inside-work-tree',
  ]);
  expect(defaults.status, defaults.stderr).toBe(0);
  expect(results('fail-git-default')[3]).toEqual([
    128,
    '',
    'fatal: control-chromatic run --fail-git failed this call',
  ]);

  // Words match whole, so a prefix of a word fails nothing, and a drive that failed nothing proves nothing.
  const never = helperRun([
    'run',
    'fail-git-never',
    '--cli',
    bundle,
    '--fail-git',
    'rev-parse --is-inside',
  ]);
  expect(never.status).toBe(3);
  expect(never.stdout).toContain(
    "-- fail-git: NEVER FIRED, no git call started with 'rev-parse --is-inside'"
  );
  expect(results('fail-git-never')[3]).toEqual([0, 'true', '']);

  for (const args of [
    ['--fail-git', 'diff', '--fail-git-exit', '0'],
    ['--fail-git', '  '],
    ['--fail-git', ''],
    // A value that is missing, so `--` became the prefix, or that holds a line break, would match nothing or everything.
    ['--fail-git', '--'],
    ['--fail-git', '\nrev-parse --is-shallow-repository'],
    ['--fail-git', 'diff', '--fail-git-exit', '0377'],
    ['--fail-git', 'diff', '--fail-git-exit', '256'],
    // An unset shell variable passed as the exit code must not fall back to the default.
    ['--fail-git', 'diff', '--fail-git-exit', ''],
    ['--fail-git-exit', '7'],
    ['--fail-git-exit', ''],
    ['--fail-git-stderr', 'fatal: boom'],
  ]) {
    const refused = helperRun(['run', 'fail-git-refused', '--cli', bundle, ...args]);
    expect(refused.status, args.join(' ')).toBe(2);
    expect(existsSync(join(root, 'runs/test/evidence/fail-git-refused/exit_code'))).toBe(false);
  }
});

it('prints nothing on stdout when git-version fails, so a failed build never becomes a PATH entry', () => {
  // Stands in for a download that fails, such as a version kernel.org doesn't have.
  writeFileSync(join(root, 'bin/curl'), '#!/bin/sh\necho "curl: (22) 404" >&2\nexit 22\n', {
    mode: 0o755,
  });
  for (const version of ['9.9.9', '2.0', '2.15.0-rc0']) {
    const result = helperRun(['git-version', version]);
    expect(result.status, version).toBe(2);
    expect(result.stdout, version).toBe('');
    expect(result.stderr, version).toContain(
      version === '9.9.9' ? 'could not build git 9.9.9' : 'usage: git-version'
    );
  }
  // An install that stopped after copying bin/git, such as one killed mid-way, is built again, not reused.
  const partial = join(root, 'runs/test/work/git-9.9.9/bin');
  mkdirSync(partial, { recursive: true });
  writeFileSync(join(partial, 'git'), '#!/bin/sh\necho "git version 9.9.9"\n', { mode: 0o755 });
  expect(helperRun(['git-version', '9.9.9']).status).toBe(2);
});

it('names a sibling branch after the copy e2e-fixture prepared, and refuses any other repo', () => {
  mkdirSync(join(root, 'e2e/fixtures/demo'), { recursive: true });
  // Stands in for `yarn fixture demo <dir>`: a repo with one commit.
  writeFileSync(
    join(root, 'bin/yarn'),
    '#!/bin/sh\ngit init -q "$3" && git -C "$3" -c user.name=t -c user.email=t@example.invalid -c commit.gpgsign=false -c core.hooksPath=/dev/null commit -q --allow-empty -m fixture\n',
    { mode: 0o755 }
  );
  const prepared = helperRun(['e2e-fixture', 'demo', 'pair']);
  expect(prepared.status, prepared.stderr).toBe(0);
  const fixture = prepared.stdout.trim().split('\n').at(-1) ?? '';
  const inFixture = (...args: string[]) =>
    spawnSync('git', args, { cwd: fixture, encoding: 'utf8' }).stdout.trim();
  const copyBranch = inFixture('branch', '--show-current');
  expect(copyBranch).toMatch(/^vcc-test-demo\.pair-[0-9a-f]+$/);
  const baseline = inFixture('rev-parse', 'HEAD');
  writeFileSync(join(fixture, 'later.txt'), 'later\n');
  expect(helperRun(['commit', fixture, 'later']).status).toBe(0);

  const sibling = helperRun(['branch', fixture, 'main', baseline]);
  expect(sibling.status, sibling.stderr).toBe(0);
  expect(sibling.stdout).toBe(`${copyBranch}-main\n`);
  expect(inFixture('branch', '--show-current')).toBe(`${copyBranch}-main`);
  expect(inFixture('rev-parse', 'HEAD')).toBe(baseline);

  // A second sibling, made from the first at HEAD, is still named after the copy, not after the first sibling.
  const second = helperRun(['branch', fixture, 'branch']);
  expect(second.status, second.stderr).toBe(0);
  expect(second.stdout).toBe(`${copyBranch}-branch\n`);
  expect(inFixture('rev-parse', 'HEAD')).toBe(baseline);

  // The developer's own checkout gets no branch.
  const branches = git('branch', '--list');
  const refused = helperRun(['branch', root, 'main']);
  expect(refused.status).toBe(2);
  expect(refused.stderr).toContain('is not a copy e2e-fixture prepared');
  expect(git('branch', '--list')).toBe(branches);
});

it.each([
  ['truncated', 'options={"projectToken":"chpt_bad_json_secret"'],
  ['a stream of values', 'options={"userToken":null} "chpt_bad_json_secret"'],
])('refuses a --node drive whose argument is %s without printing it', (_, argument) => {
  const build = helperRun(['build-ref', 'node', 'WORKTREE']);
  expect(build.status, build.stderr).toBe(0);
  writeFileSync(
    join(build.stdout.trim(), '../node.cjs'),
    'exports.run = async () => ({ code: 0 });'
  );
  const drive = helperRun([
    'run',
    'node-bad',
    '--cli',
    build.stdout.trim(),
    '--node',
    '--cwd',
    root,
    '--',
    argument,
  ]);
  const evidence = join(root, 'runs/test/evidence/node-bad');
  expect(readFileSync(join(evidence, 'exit_code'), 'utf8')).toBe('2\n');
  expect(readFileSync(join(evidence, 'stderr.txt'), 'utf8')).toContain(
    'options= is not valid JSON'
  );
  const written = spawnSync('grep', ['-rlF', 'chpt_bad_json_secret', evidence], {
    encoding: 'utf8',
  });
  expect(written.stdout).toBe('');
  expect(drive.stdout + drive.stderr).not.toContain('chpt_bad_json_secret');
});

it('drives share() from the node.cjs beside the bundle with --share against the fake index and S3', () => {
  const build = helperRun(['build-ref', 'share', 'WORKTREE']);
  expect(build.status, build.stderr).toBe(0);
  const bundle = build.stdout.trim();
  // Stands in for dist/node.cjs: reserves, uploads assets/main.js then index.html, and confirms, as share() does,
  // passing a failed upload to onError. STUB_BROKEN starts index.html before main.js finishes and calls onUrl late.
  writeFileSync(
    join(bundle, '../node.cjs'),
    `exports.share = async ({ userToken, onUrl, onError }) => {
      const broken = process.env.STUB_BROKEN === '1';
      const api = (query, variables) => fetch(process.env.CHROMATIC_INDEX_URL + '/api', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + userToken },
        body: JSON.stringify({ query, variables }),
      }).then((r) => r.json());
      const { data } = await api('mutation UploadShareMutation { uploadStorybookShare { shareId } }');
      const share = data.uploadStorybookShare;
      if (!broken) onUrl(share.shareUrl);
      const upload = (file) => {
        if (file === 'index.html' && process.env.STUB_SLOW_INDEX === '1') {
          // index.html starts at once, but its body arrives only after assets/main.js has finished.
          const boundary = 'stub-boundary';
          const part = (name, value, extra = '') => '--' + boundary + '\\r\\nContent-Disposition: form-data; name="' + name + '"' + extra + '\\r\\n\\r\\n' + value + '\\r\\n';
          const head = Object.entries(share.target.formFields).map(([k, v]) => part(k, v)).join('') + part('key', share.target.keyPrefix + '/' + file);
          const tail = part('file', 'x', '; filename="index.html"') + '--' + boundary + '--\\r\\n';
          const body = new ReadableStream({
            async start(controller) {
              controller.enqueue(new TextEncoder().encode(head));
              await new Promise((resolve) => setTimeout(resolve, 300));
              controller.enqueue(new TextEncoder().encode(tail));
              controller.close();
            },
          });
          return fetch(share.target.formAction, { method: 'POST', body, duplex: 'half', headers: { 'content-type': 'multipart/form-data; boundary=' + boundary } });
        }
        const form = new FormData();
        for (const [k, v] of Object.entries(share.target.formFields)) form.append(k, v);
        form.append('key', share.target.keyPrefix + '/' + file);
        form.append('file', new Blob(['x']), file);
        return fetch(share.target.formAction, { method: 'POST', body: form });
      };
      let status = 'complete';
      const assets = upload('assets/main.js');
      if (!broken && process.env.STUB_SLOW_INDEX !== '1') await assets;
      const index = upload('index.html');
      for (const [file, response] of [['assets/main.js', await assets], ['index.html', await index]]) {
        if (!response.ok) { status = 'error'; onError(new Error('upload failed: ' + file)); break; }
      }
      if (broken) onUrl(share.shareUrl);
      const confirmed = await api('mutation ConfirmShare($shareId: ID!, $status: ShareStatus!) { x }', { shareId: share.shareId, status });
      return { shareUrl: share.shareUrl, daysToExpire: confirmed.data.confirmStorybookShare.daysToExpire };
    };`
  );
  // A quote in the run dir's path must not end up in the report's jq program.
  const runs = join(root, 'verify "runs');
  const drive = (label: string, modes: string[] = [], env: Record<string, string> = {}) =>
    helperRun(['run', label, '--cli', bundle, '--share', '--cwd', root, '--', ...modes], {
      VERIFY_ROOT: runs,
      ...env,
    });
  const evidence = (label: string, file = 'share-api.json') =>
    readFileSync(join(runs, `test/evidence/${label}/${file}`), 'utf8');
  const record = (label: string) => JSON.parse(evidence(label));

  const ok = drive('share-ok');
  expect(ok.status, ok.stderr).toBe(0);
  expect(ok.stdout).toContain(
    'index.html started after every other upload ended; onUrl before uploads: true'
  );
  expect(ok.stdout).toContain(
    `confirm complete  (record: ${join(runs, 'test/evidence/share-ok/share-api.json')})`
  );
  expect(record('share-ok')).toMatchObject({
    returned: true,
    result: { shareUrl: 'https://share.example.invalid/share-1', daysToExpire: 7 },
    events: [
      'reserve',
      'onUrl',
      'upload-start assets/main.js',
      'upload-end assets/main.js',
      'upload-start index.html',
      'upload-end index.html',
      'confirm complete',
    ],
    checks: { contractViolations: [], unmatchedModes: [] },
  });

  // fail= matches the file's whole path in the Storybook, not its name alone; callback=throw would reject instead.
  expect(drive('share-fail', ['fail=assets/main.js']).status).toBe(0);
  expect(record('share-fail')).toMatchObject({
    error: { message: 'upload failed: assets/main.js' },
    confirmStatus: ['error'],
  });

  // A share() that starts index.html early or calls onUrl late fails the checks, whatever its result.
  expect(drive('share-broken', [], { STUB_BROKEN: '1' }).status).toBe(0);
  expect(record('share-broken').checks).toMatchObject({
    indexHtml: 'started while assets/main.js was still uploading',
    onUrlBeforeUploads: false,
  });

  // An index.html whose request arrives early but whose body finishes last still counts as started early.
  expect(drive('share-slow', [], { STUB_SLOW_INDEX: '1' }).status).toBe(0);
  expect(record('share-slow').checks.indexHtml).toBe(
    'started while assets/main.js was still uploading'
  );

  // A path mode that matches no upload makes the drive prove nothing, so it exits 3.
  expect(drive('share-unmatched', ['fail=main.js']).status).toBe(0);
  expect(evidence('share-unmatched', 'exit_code')).toBe('3\n');
  expect(record('share-unmatched').checks.unmatchedModes).toEqual(['fail=main.js']);

  for (const bad of ['reserve=erorr', 'callback=thorw', 'fial=main.js']) {
    drive('share-bad', [bad]);
    expect(evidence('share-bad', 'exit_code'), bad).toBe('2\n');
  }

  const both = helperRun([
    'run',
    'share-both',
    '--cli',
    bundle,
    '--share',
    '--node',
    '--cwd',
    root,
  ]);
  expect(both.status).not.toBe(0);
  expect(both.stderr).toContain(
    'run takes one of --action, --node, --git-info, --configuration and --share'
  );
});

it('refuses to rewrite DSNs when a --sentry build makes no dist/bin.cjs', () => {
  writeFileSync(join(root, 'no-dist'), '');
  // A file in the caller's directory that grep -r would find with no paths to search.
  writeFileSync(join(root, 'caller.js'), sentryBundle);
  const build = helperRun(['build-ref', 'empty', 'WORKTREE', '--sentry']);
  expect(build.status).toBe(2);
  expect(build.stdout).toBe('');
  expect(readFileSync(join(root, 'caller.js'), 'utf8')).toBe(sentryBundle);
});

it('refuses to drive a --sentry bundle rebuilt with the real DSN', () => {
  writeFileSync(join(root, 'bundle.cjs'), sentryBundle);
  const build = helperRun(['build-ref', 'rebuilt', 'WORKTREE', '--sentry']);
  expect(build.status, build.stderr).toBe(0);
  const bundle = build.stdout.trim();
  // A rebuild in place restores the real DSN, in a chunk as tsdown splits it, and leaves the sink marker behind.
  writeFileSync(join(bundle, '../main-chunk.cjs'), sentryBundle);
  writeFileSync(bundle, "require('./main-chunk.cjs');\n");
  const drive = helperRun(['run', 'rebuilt-drive', '--cli', bundle]);
  expect(drive.status).toBe(2);
  expect(drive.stderr).toContain('run build-ref --sentry again');
  expect(existsSync(join(root, 'runs/test/evidence/rebuilt-drive/exit_code'))).toBe(false);
});

function ciFixture(shape: string, env: Record<string, string> = {}) {
  const result = helperRun(['fixture', '--ci', shape], env);
  expect(result.status, result.stderr).toBe(0);
  const fixture = result.stdout.trim().split('\n').at(-1) ?? '';
  return (...args: string[]) => spawnSync('git', args, { cwd: fixture, encoding: 'utf8' });
}

// What each provider's checkout of `feature`, or of its pull request, leaves behind. `feature...main` resolves in
// the `local` control, and most CI users have no local `main`, so git exits 128 for them. `refs` lists every ref
// but origin/HEAD, which only newer git creates on fetch.
const pr = 'Merge feature into main';
const remotes = 'remotes/origin/feature remotes/origin/main remotes/origin/unrelated';
it.each([
  {
    shape: 'local',
    head: 'feature 3',
    commits: 58,
    shallow: false,
    mergeBase: 0,
    refs: `heads/feature heads/main heads/unrelated ${remotes} tags/v1.0`,
  },
  {
    shape: 'gha-push',
    head: 'feature 3',
    commits: 1,
    shallow: true,
    mergeBase: 128,
    refs: 'heads/feature remotes/origin/feature',
  },
  {
    shape: 'gha-pr',
    branch: '',
    head: pr,
    commits: 1,
    shallow: true,
    mergeBase: 128,
    refs: 'remotes/pull/1/merge',
  },
  {
    shape: 'gha-push-full',
    head: 'feature 3',
    commits: 58,
    shallow: false,
    mergeBase: 128,
    refs: `heads/feature ${remotes} tags/v1.0`,
  },
  {
    shape: 'gha-pr-full',
    branch: '',
    head: pr,
    commits: 62,
    shallow: false,
    mergeBase: 128,
    refs: `${remotes} remotes/pull/1/merge tags/v1.0`,
  },
  {
    shape: 'gitlab-branch',
    branch: '',
    head: 'feature 3',
    commits: 20,
    shallow: true,
    mergeBase: 128,
    refs: 'pipelines/101 remotes/origin/feature',
  },
  {
    shape: 'gitlab-mr',
    branch: '',
    head: 'feature 3',
    commits: 20,
    shallow: true,
    mergeBase: 128,
    refs: 'pipelines/102',
  },
  {
    shape: 'gitlab-branch-full',
    branch: '',
    head: 'feature 3',
    commits: 58,
    shallow: false,
    mergeBase: 128,
    refs: `pipelines/101 ${remotes} tags/v1.0`,
  },
  {
    shape: 'circleci-branch',
    head: 'feature 3',
    commits: 58,
    shallow: false,
    mergeBase: 0,
    refs: `heads/feature heads/main ${remotes} tags/v1.0`,
    filter: 'blob:none',
  },
  {
    shape: 'bitbucket',
    head: 'feature 3',
    commits: 50,
    shallow: true,
    mergeBase: 128,
    refs: 'heads/feature remotes/origin/feature',
  },
  {
    shape: 'bitbucket-docs',
    head: 'feature 3',
    commits: 50,
    shallow: true,
    mergeBase: 0,
    refs: 'heads/feature heads/main remotes/origin/feature',
  },
])(
  'fixture --ci $shape checks out what the provider does',
  ({ shape, head, branch = 'feature', commits, shallow, mergeBase, refs, filter = '' }) => {
    const git = ciFixture(shape);
    const out = (...args: string[]) => git(...args).stdout.trim();
    expect(out('log', '-1', '--format=%s')).toBe(head);
    // HEAD on `feature`, or detached where the provider checks out a commit.
    expect(git('symbolic-ref', '-q', '--short', 'HEAD').stdout.trim()).toBe(branch);
    const all = out('for-each-ref', '--format=%(refname)').split('\n');
    expect(
      all
        .filter((ref) => ref !== 'refs/remotes/origin/HEAD')
        .map((ref) => ref.slice(5))
        .join(' ')
    ).toBe(refs);
    expect(out('rev-list', '--count', 'HEAD')).toBe(String(commits));
    expect(out('rev-parse', '--is-shallow-repository')).toBe(String(shallow));
    expect(out('config', 'remote.origin.partialclonefilter')).toBe(filter);
    expect(git('merge-base', 'feature', 'main').status).toBe(mergeBase);
    if (shape === 'local') expect(git('merge-base', 'main', 'unrelated').status).toBe(1);
    // The CLI runs `git remote update` before it looks for a merge base, so every shape needs a remote that answers.
    expect(out('remote')).toBe('origin');
    expect(git('remote', 'update').status).toBe(0);
  },
  20_000
);

it('rejects a CI shape it does not know, before building anything', () => {
  for (const shape of ['nope', 'gha-push gha-pr']) {
    const result = helperRun(['fixture', '--ci', shape]);
    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
  }
  expect(existsSync(join(root, 'runs/test/work'))).toBe(false);
});

it("builds fixture --ci whatever the developer's signing settings", () => {
  const config = join(root, 'signing.gitconfig');
  writeFileSync(config, '[tag]\n\tgpgSign = true\n[push]\n\tgpgSign = true\n');
  const result = helperRun(['fixture', '--ci', 'gha-pr'], {
    GIT_CONFIG_GLOBAL: config,
    GIT_EDITOR: 'false',
  });
  expect(result.status, result.stderr).toBe(0);
});

it("builds fixture --ci in its own repos when the shell points GIT_DIR at the developer's", () => {
  const commits = git('rev-list', '--count', '--all');
  const result = helperRun(['fixture', '--ci', 'gha-push'], { GIT_DIR: join(root, '.git') });
  expect(result.status, result.stderr).toBe(0);
  expect(git('rev-list', '--count', '--all')).toBe(commits);
  expect(git('tag')).toBe('');
});

it('builds the same commits for every fixture --ci', () => {
  const first = ciFixture('gha-pr')('rev-parse', 'HEAD').stdout;
  // Git dates a commit from these variables, so any commit the helper doesn't date itself gets a new SHA.
  const date = '@946684800 +0000';
  expect(
    ciFixture('gha-pr', { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date })('rev-parse', 'HEAD')
      .stdout
  ).toBe(first);
}, 20_000);

it('leaves a proxy URL with a username and no password as it is', () => {
  const url = 'http://user@127.0.0.1:18080';
  mkdirSync(join(root, 'runs/test/evidence/no-password'), { recursive: true });
  writeFileSync(join(root, 'runs/test/evidence/no-password/stdout.txt'), url);
  const cleanup = helperRun(['cleanup'], { HTTPS_PROXY: url });
  expect(cleanup.status, cleanup.stderr).toBe(0);
  expect(readFileSync(join(root, 'runs/test/evidence/no-password/stdout.txt'), 'utf8')).toBe(url);
});

it('tunnels through the auth proxy only with its credentials, resets the first tunnel to --reset-first, and never logs the credentials', async () => {
  const freePort = () =>
    new Promise<number>((resolve) => {
      const server = createServer().listen(0, '127.0.0.1', () => {
        resolve((server.address() as AddressInfo).port);
        server.close();
      });
    });
  // The upstream the proxy tunnels to: it echoes what it receives.
  const upstream = createServer((socket) => socket.pipe(socket)).listen(0, '127.0.0.1');
  await new Promise((resolve) => upstream.once('listening', resolve));
  const target = `127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  const port = await freePort();
  const password = 'fake-proxy-p@ss';
  const proxy = spawn('node', [
    fileURLToPath(new URL('auth-proxy.mjs', import.meta.url)),
    String(port),
    'fake-user',
    password,
    '--reset-first',
    '127.0.0.1',
  ]);
  let log = '';
  proxy.stdout.on('data', (chunk) => (log += chunk));
  proxy.stderr.on('data', (chunk) => (log += chunk));
  // Sends CONNECT, then 'ping' once tunnelled, and returns everything the proxy sends back.
  const tunnel = (credentials: string) =>
    new Promise<string>((resolve, reject) => {
      let received = '';
      const socket = connectSocket(port, '127.0.0.1', () =>
        socket.write(
          `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n` +
            `Proxy-Authorization: Basic ${Buffer.from(credentials).toString('base64')}\r\n\r\n`
        )
      );
      socket.on('data', (chunk) => {
        received += chunk;
        if (received.startsWith('HTTP/1.1 200') && !received.includes('ping')) socket.write('ping');
        if (received.includes('ping')) socket.end();
      });
      socket.on('close', () => resolve(received));
      socket.on('error', reject);
    });
  try {
    while (!log.includes('listening')) {
      if (proxy.exitCode !== null) throw new Error(`proxy exited with ${proxy.exitCode}: ${log}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await expect(tunnel(`fake-user:${password}`)).rejects.toMatchObject({ code: 'ECONNRESET' });
    expect(await tunnel(`fake-user:${password}`)).toMatch(/^HTTP\/1\.1 200 .*ping$/s);
    expect(await tunnel('fake-user:wrong')).toMatch(/^HTTP\/1\.1 407 /);
  } finally {
    proxy.kill();
    upstream.close();
  }
  expect(log).toContain(`CONNECT ${target} auth=ok reset`);
  expect(log).toContain(`CONNECT ${target} auth=ok\n`);
  expect(log).toContain(`CONNECT ${target} auth=rejected`);
  expect(log).not.toContain(password);
  expect(log).not.toContain(Buffer.from(`fake-user:${password}`).toString('base64'));
});

it('reports a completed snapshot build with the status its path names, changes nothing else, and never logs the token', async () => {
  const freePort = () =>
    new Promise<number>((resolve) => {
      const server = createServer().listen(0, '127.0.0.1', () => {
        resolve((server.address() as AddressInfo).port);
        server.close();
      });
    });
  // A stand-in index: every query's build passed, and it completed only when asked about build 2.
  const seen: { path?: string; authorization?: string }[] = [];
  const index = createHttpServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      seen.push({ path: request.url, authorization: request.headers.authorization });
      const { variables } = JSON.parse(body);
      const completedAt = variables.number === 2 ? 1 : null;
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ data: { app: { build: { status: 'PASSED', completedAt } } } }));
    });
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => index.once('listening', resolve));
  const port = await freePort();
  const token = 'fake-report-token';
  const proxy = spawn(
    'node',
    [fileURLToPath(new URL('status-proxy.mjs', import.meta.url)), String(port)],
    {
      env: {
        ...process.env,
        STATUS_PROXY_UPSTREAM: `http://127.0.0.1:${(index.address() as AddressInfo).port}`,
      },
    }
  );
  let log = '';
  proxy.stdout.on('data', (chunk) => (log += chunk));
  proxy.stderr.on('data', (chunk) => (log += chunk));
  const ask = async (query: string, number: number) => {
    const response = await fetch(`http://127.0.0.1:${port}/FAILED/graphql`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables: { number } }),
    });
    const { data } = await response.json();
    return data.app.build.status;
  };
  try {
    while (!log.includes('listening')) {
      if (proxy.exitCode !== null) throw new Error(`proxy exited with ${proxy.exitCode}: ${log}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(await ask('query SnapshotBuildQuery($number: Int!) { x }', 1)).toBe('PASSED');
    expect(await ask('query SnapshotBuildQuery($number: Int!) { x }', 2)).toBe('FAILED');
    expect(await ask('query OtherQuery($number: Int!) { x }', 2)).toBe('PASSED');
  } finally {
    proxy.kill();
    index.close();
  }
  expect(seen).toEqual(Array(3).fill({ path: '/graphql', authorization: `Bearer ${token}` }));
  expect(log).toContain('{"number":2,"actualStatus":"PASSED","reportedStatus":"FAILED"}');
  expect(log.match(/reportedStatus/g)).toHaveLength(1);
  expect(log).not.toContain(token);
});

it('adds the merged pull request its path names when the walk visited its merge commit, and never logs the token', async () => {
  // A stand-in index that knows one merged pull request of its own.
  const own = { mergeCommitSha: 'aaaa', lastHeadBuild: { commit: 'bbbb' } };
  const seen: { path?: string; authorization?: string }[] = [];
  const index = createHttpServer((request, response) => {
    request.resume();
    request.on('end', () => {
      seen.push({ path: request.url, authorization: request.headers.authorization });
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ data: { app: { mergedPullRequests: [own] } } }));
    });
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => index.once('listening', resolve));
  const port = await new Promise<number>((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      resolve((server.address() as AddressInfo).port);
      server.close();
    });
  });
  const token = 'fake-merged-pr-token';
  const proxy = spawn(
    'node',
    [fileURLToPath(new URL('merged-pr-proxy.mjs', import.meta.url)), String(port)],
    {
      env: {
        ...process.env,
        MERGED_PR_PROXY_UPSTREAM: `http://127.0.0.1:${(index.address() as AddressInfo).port}`,
      },
    }
  );
  onTestFinished(() => {
    proxy.kill();
    index.close();
  });
  let log = '';
  proxy.stdout.on('data', (chunk) => (log += chunk));
  proxy.stderr.on('data', (chunk) => (log += chunk));
  const ask = async (query: string, visitedCommits: string[]) => {
    const response = await fetch(`http://127.0.0.1:${port}/c0ffee/0ddba11/graphql`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        query,
        variables: { mergeInfoList: visitedCommits.map((commit) => ({ commit })) },
      }),
    });
    const { data } = await response.json();
    return data.app.mergedPullRequests;
  };
  while (!log.includes('listening')) {
    if (proxy.exitCode !== null) throw new Error(`proxy exited with ${proxy.exitCode}: ${log}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const added = { mergeCommitSha: 'c0ffee', lastHeadBuild: { commit: '0ddba11' } };
  const mergeQuery = 'query MergeCommitsQuery($mergeInfoList: [MergedInfoInput]!) { x }';
  expect(await ask(mergeQuery, ['1234', 'c0ffee00'])).toEqual([own, added]);
  expect(await ask(mergeQuery, ['1234'])).toEqual([own]);
  expect(await ask('query OtherQuery { x }', ['c0ffee00'])).toEqual([own]);
  expect(seen).toEqual(Array(3).fill({ path: '/graphql', authorization: `Bearer ${token}` }));
  expect(log).toContain('{"mergeCommitSha":"c0ffee","headBuildCommit":"0ddba11","visited":true}');
  expect(log).toContain('{"mergeCommitSha":"c0ffee","headBuildCommit":"0ddba11","visited":false}');
  expect(log.match(/visited/g)).toHaveLength(2);
  expect(log).not.toContain(token);
});

it('sends a bad message then late progress, or refuses the handshake and holds it, in fake-notify', async () => {
  const start = async (mode: string) => {
    const port = await new Promise<number>((resolve) => {
      const server = createServer().listen(0, '127.0.0.1', () => {
        resolve((server.address() as AddressInfo).port);
        server.close();
      });
    });
    const notify = spawn('node', [
      fileURLToPath(new URL('fake-notify.mjs', import.meta.url)),
      String(port),
      mode,
    ]);
    // Runs even when the test times out, so a hung wait never leaves the server running.
    onTestFinished(() => {
      notify.kill();
    });
    let log = '';
    notify.stderr.on('data', (chunk) => (log += chunk));
    // Settles on `listening`, or on exit, which also fires when onTestFinished kills a server that
    // never got there.
    await new Promise<void>((resolve, reject) => {
      notify.stdout.on('data', (chunk) => {
        log += chunk;
        if (log.includes('"listening"')) resolve();
      });
      notify.on('exit', (code, signal) =>
        reject(new Error(`fake-notify exited with ${code ?? signal}: ${log}`))
      );
    });
    return { port, notify, log: () => log };
  };

  const bad = await start('bad-message');
  const messages = await new Promise<string[]>((resolve, reject) => {
    const received: string[] = [];
    const client = new WebSocket(`ws://127.0.0.1:${bad.port}/build/b`);
    onTestFinished(() => {
      client.terminate();
    });
    client.on('message', (data) => {
      received.push(data.toString());
      if (received.length === 3) {
        client.terminate();
        resolve(received);
      }
    });
    client.on('error', reject);
  });
  expect(messages).toEqual([
    'not json',
    '{"inProgressCount":4242,"status":"IN_PROGRESS"}',
    '{"inProgressCount":4242,"status":"IN_PROGRESS"}',
  ]);

  const refuse = await start('refuse');
  const response = await new Promise<string>((resolve, reject) => {
    const socket = connectSocket(refuse.port, '127.0.0.1', () =>
      socket.write(
        'GET /build/b HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
          'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n'
      )
    );
    let received = '';
    socket.on('data', (chunk) => (received += chunk));
    socket.on('end', () => reject(new Error('fake-notify ended the refused connection')));
    socket.on('error', reject);
    // Still open after 300 ms: only the client ends it.
    setTimeout(() => {
      socket.end();
      resolve(received);
    }, 300);
  });
  expect(response).toMatch(/^HTTP\/1\.1 401 /);
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(refuse.log()).toContain('"event":"client-ended"');
});

it('records nothing from an envelope the sink rejects', async () => {
  const out = join(root, 'sink.jsonl');
  const ready = join(root, 'sink.ready');
  const port = await new Promise<string>((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      resolve(String((server.address() as AddressInfo).port));
      server.close();
    });
  });
  const sink = spawn('node', [
    join(root, '.agents/skills/verify-chromatic-cli/scripts/sentry-sink.mjs'),
    port,
    out,
    ready,
  ]);
  try {
    while (!existsSync(ready)) {
      if (sink.exitCode !== null) throw new Error(`sink exited with ${sink.exitCode}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const post = (body: string) =>
      fetch(`http://127.0.0.1:${port}/api/1/envelope/`, { method: 'POST', body });
    // A good item, then a line that isn't JSON.
    expect(
      (await post('{}\n{"type":"event"}\n{"message":"rejected"}\n{"type":"event"}\nnot json'))
        .status
    ).toBe(400);
    expect((await post('{}\n{"type":"event"}\n{"message":"kept"}')).status).toBe(200);
  } finally {
    sink.kill();
  }
  expect(readFileSync(out, 'utf8')).toBe('{"type":"event","payload":{"message":"kept"}}\n');
});

it('keeps every secret input, CLI token flag, project token and proxy password out of what the helper writes', () => {
  // The Action's secret inputs, read from action.yml so a new one is covered too, plus the
  // removed `token` input (a GitHub token), which workflows may still pass.
  const actionYml = readFileSync(new URL('../../../../action.yml', import.meta.url), 'utf8');
  const secretInputs = [
    ...[...actionYml.matchAll(/^  (\w+):/gm)]
      .map(([, name]) => name)
      .filter((name) => /token/i.test(name)),
    'token',
  ];
  expect(secretInputs).toEqual(expect.arrayContaining(['projectToken', 'token']));
  const fakes = secretInputs.map((name) => `fake-${name}-secret`);
  // Node takes everything up to the last @ as the password, and perl must match it literally.
  const proxyPassword = 'fake.proxy+pa$s@word';
  const httpProxyPassword = 'fake-http-proxy-password';
  const schemelessPassword = 'fake/schemeless-password';
  const lowerHttpsPassword = '-fake-lower-https-password';
  // Like the CLI's debug log, and https-proxy-agent's DEBUG output, which prints the parsed URL with
  // its password percent-encoded (fake.proxy+pa$s%40word). Like the CLI's `Invalid --project-token`
  // error, it also prints every token it received, from its arguments and environment (trimmed, as the
  // Action's getInput does), to both streams and to its diagnostics file.
  writeFileSync(
    join(root, 'bundle.cjs'),
    'const { HTTPS_PROXY, http_proxy, HTTP_PROXY, https_proxy } = process.env;' +
      'console.log(`Using proxy agent ${HTTPS_PROXY} ${http_proxy} ${HTTP_PROXY} ${https_proxy} ${new URL(HTTPS_PROXY).href}`);' +
      "const received = [...process.argv.slice(2).filter((arg) => !arg.includes('://')), ...Object.entries(process.env).filter(([name]) => /TOKEN/.test(name)).map(([, value]) => value?.trim())].join(' ');" +
      'console.log(`Invalid token ${received}`); console.error(`Invalid token ${received}`);' +
      "const diagnostics = process.argv.indexOf('--diagnostics-file');" +
      "if (diagnostics > 0) require('fs').writeFileSync(process.argv[diagnostics + 1], received);"
  );
  const build = helperRun(['build-ref', 'secrets', 'WORKTREE']);
  expect(build.status, build.stderr).toBe(0);
  const bundle = build.stdout.trim();
  // Stands in for action/register.cjs, and like the CLI's debug log, prints the proxy URL.
  mkdirSync(join(bundle, '../../action'));
  writeFileSync(join(bundle, '../../action/register.cjs'), readFileSync(bundle));
  const env = {
    HTTPS_PROXY: `http://me@example.com:${proxyPassword}@127.0.0.1:8`,
    http_proxy: `http://user:${httpProxyPassword}@127.0.0.1:9`,
    HTTP_PROXY: `user:${schemelessPassword}@127.0.0.1:7`,
    https_proxy: `http://user:${lowerHttpsPassword}@127.0.0.1:6`,
    // perl must match it literally.
    CHROMATIC_PROJECT_TOKEN: 'fake-env+secret',
  };
  const diagnosticsFile = join(root, 'runs/test/evidence/secrets-cli/d.json');
  // The runner matches input names in any case and trims their values.
  const inputs = secretInputs.map((name, index) => `${name.toLowerCase()}= ${fakes[index]} `);
  const action = helperRun(
    ['run', 'secrets-action', '--cli', bundle, '--action', '--cwd', root, '--', ...inputs],
    env
  );
  expect(action.status, action.stderr).toBe(0);
  const cli = helperRun(
    [
      'run',
      'secrets-cli',
      '--cli',
      bundle,
      '--',
      '--projectToken=fake-cli-secret',
      '--projectToken',
      'fake-space-secret',
      '-t',
      'fake-t-secret',
      '-tfake-glued-secret',
      '--project-token=fake-equals-secret',
      '--diagnostics-file',
      diagnosticsFile,
      '--storybook-url=http://me@example.com:p@fake-url-secret@127.0.0.1:6006/',
    ],
    env
  );
  expect(cli.status, cli.stderr).toBe(0);
  // tty drives need tmux, which CI runners may not have.
  const tmux = spawnSync('tmux', ['-V']).status === 0;
  if (tmux) {
    const tty = helperRun(
      ['tty', 'secrets-tty', '--cli', bundle, '--', '-t', 'fake-tty-secret'],
      env
    );
    expect(tty.status, tty.stderr).toBe(0);
    expect(readFileSync(join(root, 'runs/test/evidence/secrets-tty/pane.txt'), 'utf8')).toContain(
      'Invalid token -t REDACTED'
    );
  }
  const secrets = [
    ...fakes,
    proxyPassword,
    'fake.proxy+pa$s%40word',
    httpProxyPassword,
    schemelessPassword,
    lowerHttpsPassword,
    'fake-cli-secret',
    'fake-space-secret',
    'fake-t-secret',
    'fake-tty-secret',
    'fake-glued-secret',
    'fake-equals-secret',
    env.CHROMATIC_PROJECT_TOKEN,
    'fake-url-secret',
  ];
  const leaked = () =>
    spawnSync('grep', ['-rlF', ...secrets.flatMap((secret) => ['-e', secret]), 'runs'], {
      cwd: root,
      encoding: 'utf8',
    });
  // The drives did print the tokens, so each one was replaced in the files they left behind.
  expect(readFileSync(join(root, 'runs/test/evidence/secrets-cli/stderr.txt'), 'utf8')).toContain(
    'Invalid token --projectToken=REDACTED --projectToken REDACTED -t REDACTED -tREDACTED --project-token=REDACTED'
  );
  expect(leaked().stdout).toBe('');
  // A debug log copied into the evidence after its drive.
  writeFileSync(
    join(root, 'runs/test/evidence/secrets-cli/chromatic.log'),
    `${env.HTTPS_PROXY} ${env.CHROMATIC_PROJECT_TOKEN}`
  );
  const cleanup = helperRun(['cleanup'], env);
  expect(cleanup.status, cleanup.stderr).toBe(0);
  // Nor did the helper print them.
  for (const secret of secrets) expect(action.stdout + cli.stdout).not.toContain(secret);
  // The drives did print the proxy URL, with its password replaced.
  expect(
    readFileSync(join(root, 'runs/test/evidence/secrets-action/stdout.txt'), 'utf8')
  ).toContain(
    'http://me@example.com:REDACTED@127.0.0.1:8 http://user:REDACTED@127.0.0.1:9 user:REDACTED@127.0.0.1:7 http://user:REDACTED@127.0.0.1:6 http://me%40example.com:REDACTED@127.0.0.1:8/'
  );
  const written = leaked();
  expect(written.stdout).toBe('');
  expect(written.status).toBe(1);
});

it('renders stories from its own server, counts every failed story, and leaves no stale or partial result when a run fails', () => {
  copyFileSync(
    new URL('./render-stories.js', import.meta.url),
    join(root, '.agents/skills/verify-chromatic-cli/scripts/render-stories.js')
  );
  mkdirSync(join(root, '.storybook'));
  // The Storybook build is a stub that writes the files the helper serves and checks.
  writeFileSync(
    join(root, 'bin/yarn'),
    '#!/bin/sh\n[ "$1" = build-storybook ] || exit 1\nmkdir -p "$3"\necho "storybook of $PWD" > "$3/iframe.html"\necho "{}" > "$3/preview-stats.json"\n',
    { mode: 0o755 }
  );
  // The browser is a stub: open fetches the page it is given, and eval answers from files the test writes.
  writeFileSync(
    join(root, 'bin/agent-browser'),
    `#!/bin/sh
cd "${root}"
shift 2
case "$1" in
  open) curl -fsS "$2" > browser-page ;;
  eval) case "$2" in
    window.__storiesDone) cat browser-done ;;
    JSON.stringify*) cat browser-out ;;
    *) echo '"started"' ;;
  esac ;;
esac
`,
    { mode: 0o755 }
  );
  // Another listener on this machine, which takes any port a probe finds free and releases before the server binds
  // it. The python3 shim plays that race: a one-shot free-port probe gets the rival's port.
  const rival = join(root, 'rival');
  mkdirSync(rival);
  writeFileSync(join(rival, 'iframe.html'), 'rival listener\n');
  const rivalServer = spawn('python3', [
    '-c',
    'import functools, http.server, sys\nserver = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=sys.argv[1]))\nopen(sys.argv[2], "w").write(str(server.server_address[1]))\nserver.serve_forever()',
    rival,
    join(rival, 'port'),
  ]);
  onTestFinished(() => {
    rivalServer.kill();
  });
  const waited = spawnSync('sh', [
    '-c',
    'for i in $(seq 50); do [ -s "$1" ] && exit 0; sleep 0.1; done; exit 1',
    'sh',
    join(rival, 'port'),
  ]);
  expect(waited.status).toBe(0);
  const python = spawnSync('sh', ['-c', 'command -v python3'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(
    join(root, 'bin/python3'),
    `#!/bin/sh\ncase "$*" in *serve_forever*) ;; *socket*) cat "${join(rival, 'port')}"; echo; exit 0 ;; esac\nexec "${python}" "$@"\n`,
    { mode: 0o755 }
  );
  const result = {
    a: '<p>a</p>',
    b: 'ERRORED: {"title":"bad args"}',
    c: 'THREW: boom',
    d: 'timeout',
    e: 'SKIPPED: d timed out',
  };
  writeFileSync(join(root, 'browser-done'), 'true\n');
  writeFileSync(join(root, 'browser-out'), `${JSON.stringify(JSON.stringify(result))}\n`);
  const stories = join(root, 'runs/test/evidence/one/stories.json');

  const first = helperRun(['stories', 'one']);
  expect(first.status, first.stderr).toBe(0);
  expect(first.stdout).toContain(`5 stories, 4 failed to render: ${stories}`);
  expect(JSON.parse(readFileSync(stories, 'utf8'))).toEqual(result);
  // The page came from the helper's own server for this build.
  expect(readFileSync(join(root, 'browser-page'), 'utf8')).toBe(
    `storybook of ${realpathSync(root)}\n`
  );

  // A rerun refused before it starts still removes the last run's file.
  const refused = helperRun(['stories', 'one']);
  expect(refused.status).toBe(2);
  expect(refused.stderr).toContain('already exists');
  expect(existsSync(stories)).toBe(false);

  // A result the browser can't hand back whole leaves no file, empty or partial.
  expect(helperRun(['cleanup']).status).toBe(0);
  writeFileSync(join(root, 'browser-out'), '"{\\"a\\": \n');
  const unreadable = helperRun(['stories', 'one']);
  expect(unreadable.status).toBe(2);
  expect(unreadable.stderr).toContain('could not read the rendered stories');
  expect(readdirSync(dirname(stories))).toEqual(['command.txt']);

  expect(helperRun(['cleanup']).status).toBe(0);
  writeFileSync(join(root, 'browser-done'), 'false\n');
  const rerun = helperRun(['stories', 'one'], { STORIES_TIMEOUT: '1' });
  expect(rerun.status).toBe(2);
  expect(rerun.stderr).toContain('rendering the stories took over 1s');
  expect(existsSync(stories)).toBe(false);
});

it.each([
  {
    hung: 'd',
    selected: ['a', 'b', 'c', 'd'],
    out: { e: 'SKIPPED: d timed out', d: 'timeout' },
  },
  { hung: 'e', selected: ['a', 'b', 'c', 'd', 'e'], out: { d: '<p>d</p>', e: 'timeout' } },
])(
  'render-stories records each story once it settles and stops after story $hung times out',
  async ({ hung, selected, out }) => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    // A stand-in for Storybook's preview. Each story settles 100ms after it's selected: b errors and c throws,
    // leaving the last story's HTML on the page, the hung one never settles, and the rest render.
    const handlers = new Map<string, (payload?: unknown) => void>();
    const selections: string[] = [];
    const root = { innerHTML: '' };
    const settle: Record<string, () => void> = {
      b: () => handlers.get('storyErrored')?.({ title: 'bad args' }),
      c: () => handlers.get('storyThrewException')?.({ message: 'boom' }),
    };
    const window: Record<string, unknown> = {
      __STORYBOOK_ADDONS_CHANNEL__: {
        on: (event: string, handler: () => void) => handlers.set(event, handler),
        off: (event: string) => handlers.delete(event),
        emit: (_event: string, { storyId }: { storyId: string }) => {
          selections.push(storyId);
          if (storyId === hung) return;
          setTimeout(
            settle[storyId] ??
              (() => {
                root.innerHTML = `<p>${storyId}</p>`;
                handlers.get('storyRendered')?.();
              }),
            100
          );
        },
      },
    };
    const index = {
      entries: Object.fromEntries(
        ['e', 'c', 'a', 'docs', 'd', 'b'].map((id) => [
          id,
          { id, type: id === 'docs' ? 'docs' : 'story' },
        ])
      ),
    };
    const fetch = async () => ({ json: async () => index });
    const document = { querySelector: () => root };
    const script = readFileSync(new URL('render-stories.js', import.meta.url), 'utf8');
    new Function('window', 'fetch', 'document', script)(window, fetch, document);

    expect(window.__storiesDone).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(window.__storiesDone).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(window.__storiesDone).toBe(true);
    expect(window.__storiesOut).toEqual({
      a: '<p>a</p>',
      b: 'ERRORED: {"title":"bad args"}',
      c: 'THREW: boom',
      ...out,
    });
    // Selecting another story while one still loads makes Storybook reload the page and lose every result.
    expect(selections).toEqual(selected);
  }
);
