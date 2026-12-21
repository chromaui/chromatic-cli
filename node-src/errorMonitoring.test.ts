import './errorMonitoring';

import { getCliCommand } from '@antfu/ni';
import * as Sentry from '@sentry/node';
import chalk from 'chalk';
import { execa, ExecaError } from 'execa';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { getCommit, getRepositoryRoot, GitError, GitTimeout, openRepository } from './git';
import GraphQLClient from './io/graphqlClient';
import { installDependencies } from './lib/installDependencies';
import * as log from './lib/log';
import { exitCodes, TaskFailure } from './lib/setExitCode';

vi.mock('@antfu/ni');

// The filters are tested through the options the module passes to `Sentry.init`.
const { beforeBreadcrumb, beforeSend } = Sentry.getClient()?.getOptions() ?? {};
const filterErrorEvent = (event: Sentry.ErrorEvent, hint: Sentry.EventHint = {}) =>
  beforeSend?.(event, hint) as Sentry.ErrorEvent;
const filterBreadcrumb = (breadcrumb: Sentry.Breadcrumb) => beforeBreadcrumb?.(breadcrumb);

const redError = chalk.red('error');
const blueMessage = chalk.blue('message');

// The error git fails with when it looks for the root of a repository in a directory.
const rootOf = (cwd: string) =>
  getRepositoryRoot(
    openRepository({ log: log.createLogger({}), timeout: GitTimeout.default(), cwd })
  ).catch((error: unknown) => error);

// Stands in for a failure that is hard to cause on purpose, such as a shell reporting a killed git.
const execaError = (fields: Partial<ExecaError>) => Object.assign(new ExecaError(), fields);

const fingerprintOf = (originalException: unknown, event = {} as Sentry.ErrorEvent) =>
  filterErrorEvent(event, { originalException }).fingerprint;

// Runs the dependency install with `command` and `args` as the package manager's install command.
const install = async (command: string, ...args: string[]) => {
  vi.mocked(getCliCommand).mockResolvedValue({ command, args });
  return installDependencies().catch((error) => error);
};

describe('filterErrorEvent', () => {
  it('removes ANSI from error.message', () => {
    const actual = filterErrorEvent({ message: redError } as Sentry.ErrorEvent);
    expect(actual.message).toBe('error');
  });

  it('remove ANSI from exceptions', () => {
    const actual = filterErrorEvent({
      exception: { values: [{ value: redError }, { value: redError }] },
    } as Sentry.ErrorEvent);
    expect(actual.exception?.values?.[0].value).toBe('error');
    expect(actual.exception?.values?.[1].value).toBe('error');
  });

  it('drops task failures the user has to fix and keeps the rest', () => {
    const event = { exception: { values: [{ value: 'Command failed' }] } } as Sentry.ErrorEvent;
    const exitCode = exitCodes.NPM_BUILD_STORYBOOK_FAILED;

    expect(
      filterErrorEvent(event, {
        originalException: new TaskFailure('Command failed', { exitCode, userError: true }),
      })
    ).toBeNull();
    expect(
      filterErrorEvent(event, {
        originalException: new TaskFailure('Command failed', { exitCode }),
      })
    ).toBe(event);
  });

  it('drops commands stopped by SIGTERM or SIGINT from outside, but not by execa itself', async () => {
    const event = { exception: { values: [{ value: 'Command was killed' }] } } as Sentry.ErrorEvent;
    const stop = async (signal: NodeJS.Signals) => {
      // Waits on stdin until killed, like a long listing interrupted by a CI job being cancelled.
      const subprocess = execa('git', ['hash-object', '--stdin']);
      subprocess.kill(signal);
      return subprocess.catch((error) => error);
    };
    const terminated = await stop('SIGTERM');
    const interrupted = await stop('SIGINT');
    expect([terminated.signal, interrupted.signal]).toEqual(['SIGTERM', 'SIGINT']);

    for (const originalException of [
      terminated,
      interrupted,
      execaError({ command: 'git ls-files', exitCode: 143 }),
      execaError({ command: 'yarn build-storybook', exitCode: 130 }),
      // Such as TurboSnap's GitCommandError around a failed `git diff`, wrapped once more.
      new Error('TurboSnap failed', {
        cause: new Error('Git command failed: git diff', { cause: terminated }),
      }),
    ]) {
      expect(filterErrorEvent(event, { originalException })).toBeNull();
    }

    // execa sends SIGTERM for its own timeout and cancel signal too.
    const timedOut = await execa('git', ['hash-object', '--stdin'], { timeout: 1 }).catch(
      (error) => error
    );
    const controller = new AbortController();
    const canceling = execa('git', ['hash-object', '--stdin'], {
      cancelSignal: controller.signal,
    });
    controller.abort();
    const canceled = await canceling.catch((error) => error);
    // Keeps writing until execa kills it for outgrowing the buffer.
    const overflowed = await execa(
      process.execPath,
      ['--eval', 'setInterval(() => process.stdout.write("output"), 1)'],
      { maxBuffer: 5 }
    ).catch((error) => error);
    expect([timedOut.signal, canceled.signal, overflowed.signal]).toEqual([
      'SIGTERM',
      'SIGTERM',
      'SIGTERM',
    ]);

    for (const originalException of [
      timedOut,
      canceled,
      overflowed,
      await stop('SIGKILL'),
      execaError({ command: 'git ls-files', exitCode: 137 }),
    ]) {
      expect(filterErrorEvent(event, { originalException })).toBe(event);
    }
  });

  it('drops a failed dependency install, also as the cause of a task failure', async () => {
    const event = { exception: { values: [{ value: 'Command failed' }] } } as Sentry.ErrorEvent;
    // A package manager that isn't installed.
    const notInstalled = await install('chromatic-no-such-package-manager', 'install');
    // One killed by SIGKILL, such as by the runner running out of memory. Unlike other commands,
    // which the test above keeps reportable when killed like this, an install is dropped.
    const killed = await install(process.execPath, '--eval', "process.kill(process.pid,'SIGKILL')");
    expect([notInstalled.code, killed.signal]).toEqual(['ENOENT', 'SIGKILL']);

    for (const installError of [notInstalled, killed]) {
      const taskFailure = new TaskFailure('Failed to install dependencies', {
        exitCode: exitCodes.NPM_INSTALL_FAILED,
        cause: installError,
      });
      expect(filterErrorEvent(event, { originalException: installError })).toBeNull();
      expect(filterErrorEvent(event, { originalException: taskFailure })).toBeNull();
    }
  });

  it('drops index outages, also as the cause of another error', async () => {
    const event = { exception: { values: [{ value: 'No data' }] } } as Sentry.ErrorEvent;
    // The index answers { app: null } with no errors when it can't load the project.
    const client = new GraphQLClient(
      { env: {}, log: log.createLogger() } as any,
      'http://index',
      {}
    );
    client.client.fetch = async () => ({ json: async () => ({ data: { app: null } }) }) as any;
    const outage = await client.runQuery('query { app { id } }', {}).catch((error) => error);
    const wrapped = new Error('Lookup failed', { cause: outage });

    expect(filterErrorEvent(event, { originalException: outage })).toBeNull();
    expect(filterErrorEvent(event, { originalException: wrapped })).toBeNull();
  });

  it.each([['stdout'], ['stderr']] as const)(
    'drops a write to a closed %s, adding no listener, and keeps other stream errors',
    async (name) => {
      const event = { exception: { values: [{ value: 'write EPIPE' }] } } as Sentry.ErrorEvent;
      const closed = Object.assign(new Error('write EPIPE'), { code: 'EPIPE', syscall: 'write' });
      const other = Object.assign(new Error('write EIO'), { code: 'EIO', syscall: 'write' });
      // Such as a child process's stdin, which the stream never emits.
      const elsewhere = Object.assign(new Error('write EPIPE'), {
        code: 'EPIPE',
        syscall: 'write',
      });
      // Node's console ignores its own failed writes only while a stream has no `error` listener,
      // as in the CLI. Vitest adds one of its own, so take it off while the stream emits.
      const listeners = process[name].listeners('error') as ((error: Error) => void)[];
      process[name].removeAllListeners('error');
      onTestFinished(() => {
        for (const listener of listeners) process[name].on('error', listener);
      });
      await initOptions({});
      expect(process[name].listenerCount('error')).toBe(0);
      expect(() => process[name].emit('error', closed)).toThrow(closed);
      expect(() => process[name].emit('error', other)).toThrow(other);
      expect(filterErrorEvent(event, { originalException: closed })).toBeNull();
      expect(filterErrorEvent(event, { originalException: other })).not.toBeNull();
      expect(filterErrorEvent(event, { originalException: elsewhere })).not.toBeNull();
    }
  );

  it('drops a git command that fails because git is not installed and keeps other git failures', async () => {
    const event = { exception: { values: [{ value: 'git failed' }] } } as Sentry.ErrorEvent;
    const directory = await mkdtemp(path.join(tmpdir(), 'not-a-repo-'));
    onTestFinished(() => {
      vi.unstubAllEnvs();
      return rm(directory, { recursive: true });
    });
    vi.stubEnv('PATH', '');
    const notInstalled = await rootOf(directory);
    vi.unstubAllEnvs();
    vi.stubEnv('GIT_CEILING_DIRECTORIES', path.dirname(directory));
    const notARepo = await rootOf(directory);
    // Fails the spawn with ENOENT too, though git is installed.
    const missingCwd = await rootOf(path.join(directory, 'missing'));

    expect(notInstalled).toHaveProperty('name', 'GitError');
    expect(filterErrorEvent(event, { originalException: notInstalled })).toBeNull();
    expect(filterErrorEvent(event, { originalException: notARepo })).toBe(event);
    expect(filterErrorEvent(event, { originalException: missingCwd })).toBe(event);
  });

  it('groups a git command killed by a signal with one whose shell exited 137', async () => {
    const subprocess = execa('git', ['hash-object', '--stdin']);
    subprocess.kill('SIGKILL');
    const killed = await subprocess.catch((error) => error);

    expect(killed.signal).toBe('SIGKILL');
    expect(fingerprintOf(killed)).toEqual(
      fingerprintOf(execaError({ command: 'git hash-object -w --stdin', exitCode: 137 }))
    );
    // The git module throws it as a failed GitError, which groups the same way.
    expect(
      fingerprintOf(
        new GitError('failed', ['git', 'hash-object', '--stdin'], killed.message, { cause: killed })
      )
    ).toEqual(fingerprintOf(killed));
    expect(fingerprintOf(killed)).not.toEqual(
      fingerprintOf(execaError({ command: 'git hash-object --stdin', exitCode: 128 }))
    );
  });

  it('counts only exit codes above 129 as a signal, since git exits 128 or 129 itself', () => {
    const killed = fingerprintOf(execaError({ command: 'git log', signal: 'SIGKILL' }));
    expect(fingerprintOf(execaError({ command: 'git log', exitCode: 131 }))).toEqual(killed);
    expect(fingerprintOf(execaError({ command: 'git log', exitCode: 129 }))).not.toEqual(killed);
  });

  it('keeps git output that outgrew the buffer apart from killed commands', async () => {
    const overflowed = await execa('git', ['--version'], { maxBuffer: 5 }).catch((error) => error);

    expect(overflowed.isMaxBuffer).toBe(true);
    // Whether git had already exited when execa stopped reading it, or execa's SIGTERM killed it,
    // the overflow is still reported, and only the overflow counts.
    const { command } = overflowed;
    expect(fingerprintOf(overflowed)).toEqual(['git-command-max-buffer', 'git --version']);
    expect(
      fingerprintOf(
        new GitError('failed', ['git', '--version'], overflowed.message, { cause: overflowed })
      )
    ).toEqual(['git-command-max-buffer', 'git --version']);
    expect(fingerprintOf(overflowed)).not.toEqual(
      fingerprintOf(execaError({ command, exitCode: 0 }))
    );
    expect(fingerprintOf(overflowed)).not.toEqual(
      fingerprintOf(execaError({ command, signal: 'SIGKILL' }))
    );
  });

  it('groups a failed git command by subcommand and exit code, not its arguments', async () => {
    // A git directory that doesn't exist fails the same way wherever the test runs.
    const gitDirectory = path.join(tmpdir(), `missing-repository-${process.pid}-${Date.now()}`);
    const failed = await execa('git', [
      `--git-dir=${gitDirectory}`,
      'merge-base',
      '--all',
      'feature-a',
      'main',
    ]).catch((error) => error);

    expect(failed.exitCode).toBe(128);
    expect(fingerprintOf(failed)).toEqual(
      fingerprintOf(
        execaError({ command: 'git merge-base --all feature-b develop', exitCode: 128 })
      )
    );
    expect(fingerprintOf(failed)).not.toEqual(
      fingerprintOf(execaError({ command: 'git merge-base --all feature-b develop', exitCode: 1 }))
    );
  });

  it('groups a git failure by its kind and subcommand, not its arguments', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'empty-repo-'));
    onTestFinished(() => rm(directory, { recursive: true }));
    vi.stubEnv('GIT_CEILING_DIRECTORIES', path.dirname(directory));
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    const notARepo = await rootOf(directory);
    await execa('git', ['init', '--quiet', directory]);
    const repository = openRepository({
      log: log.createLogger({}),
      timeout: GitTimeout.default(),
      cwd: directory,
    });
    const failed = await getCommit(repository, 'missing-branch').catch((error) => error);
    const timedOut = (...args: string[]) =>
      fingerprintOf(new GitError('timeout', ['git', ...args], 'Git command timed out'));

    expect(fingerprintOf(notARepo)).toEqual(['git-not-a-repository', 'git rev-parse']);
    expect(timedOut('log', '-n', '1', 'feature-a')).toEqual(['git-timeout', 'git log']);
    expect(timedOut('log', 'feature-b')).toEqual(timedOut('log', '-n', '1', 'feature-a'));
    expect(timedOut('rev-parse', 'HEAD')).not.toEqual(timedOut('log'));
    // A failed command keeps the grouping it had before it became a GitError.
    expect(failed).toBeInstanceOf(GitError);
    expect(fingerprintOf(failed)).toEqual(['git-command-failed', 'git log', 'exit code 128']);
  });

  it("doesn't take the value of -c or -C for the subcommand", () => {
    const diff = ['-C', 'packages/ui', '-c', 'diff.relative=false', 'diff', '--name-only'];

    expect(fingerprintOf(new GitError('timeout', ['git', ...diff], 'timed out'))).toEqual([
      'git-timeout',
      'git diff',
    ]);
    expect(
      fingerprintOf(execaError({ command: `git ${diff.join(' ')} main`, exitCode: 128 }))
    ).toEqual(['git-command-failed', 'git diff', 'exit code 128']);
  });

  it('names a git command with only options by its first option', () => {
    const version = fingerprintOf(execaError({ command: 'git --version', exitCode: 1 }));
    expect(version).toBeDefined();
    expect(version).not.toEqual(
      fingerprintOf(execaError({ command: 'git merge-base --all feature-b develop', exitCode: 1 }))
    );
  });

  it('redacts every logger secret everywhere in the event', () => {
    const token = 'ghp_notARealToken';
    const userToken = 'notARealUserToken';
    const logger = log.createLogger();
    logger.setSecrets([token, userToken]);
    onTestFinished(() => logger.setSecrets([]));
    // Sentry's own scope objects reference each other, so scrubbing them would never finish.
    const scope: Record<string, unknown> = {};
    scope.self = scope;

    const actual = filterErrorEvent({
      type: undefined,
      message: `failed with ${token}`,
      exception: { values: [{ value: `Invalid --project-token '${token}'` }] },
      breadcrumbs: [{ category: 'console', message: `Invalid --project-token '${token}'` }],
      extra: { argv: ['-t', token, '--user-token', userToken] },
      sdkProcessingMetadata: { scope },
    });

    expect(actual).toMatchObject({
      message: 'failed with <redacted>',
      exception: { values: [{ value: "Invalid --project-token '<redacted>'" }] },
      breadcrumbs: [{ message: "Invalid --project-token '<redacted>'" }],
      extra: { argv: ['-t', '<redacted>', '--user-token', '<redacted>'] },
    });
    expect(actual.sdkProcessingMetadata?.scope).toBe(scope);
  });

  it('redacts token-shaped strings the CLI was not given, and nothing else', () => {
    // Built at runtime so secret scanners don't flag fake tokens in the source. Each prefix gets a
    // 36-character body, as GitHub and npm tokens have; Chromatic project tokens have 15.
    const body = 'a1B2'.repeat(9);
    const prefixed = ['ghp_', 'gho_', 'ghu_', 'ghs_', 'ghr_', 'npm_', 'chp_'].map((p) => p + body);
    const project = `chpt_${'0f'.repeat(7)}a`;
    const fineGrained = `github_pat_11${body.slice(0, 20)}_${body}${body.slice(0, 23)}`;
    const [github, app] = prefixed;
    const untouched = [
      'npm_config_registry=https://registry.npmjs.org/',
      'GITHUB_TOKEN NPM_TOKEN ghp_short npm_abcdefghijk',
      '/home/runner/work/my-app/node_modules/.cache',
      'git rev-list 0123456789abcdef0123456789abcdef01234567',
      'https://index.chromatic.com/graphql?appId=abc123',
    ].join(' ');

    const actual = filterErrorEvent({
      type: undefined,
      message: `${untouched} ${prefixed.join(' ')}`,
      exception: {
        values: [{ value: `Command failed: NPM_TOKEN=${prefixed[5]} yarn build ${github}` }],
      },
      // ANSI codes run straight into the token, so a word boundary before it would miss it.
      breadcrumbs: [{ message: `\u001B[1m${app}\u001B[22m`, data: { arguments: [fineGrained] } }],
      extra: { env: `CHROMATIC_PROJECT_TOKEN=${project}` },
    });

    expect(actual).toMatchObject({
      message: `${untouched} ${prefixed.map(() => '<redacted>').join(' ')}`,
      exception: {
        values: [{ value: 'Command failed: NPM_TOKEN=<redacted> yarn build <redacted>' }],
      },
      breadcrumbs: [
        { message: '\u001B[1m<redacted>\u001B[22m', data: { arguments: ['<redacted>'] } },
      ],
      extra: { env: 'CHROMATIC_PROJECT_TOKEN=<redacted>' },
    });
    expect(filterBreadcrumb({ category: 'console', message: `${untouched} ${app}` })).toEqual({
      category: 'console',
      message: `${untouched} <redacted>`,
    });
  });

  it('leaves frame paths, the fingerprint, and the release to configured secrets only', () => {
    // A name that only looks like a token, such as a package folder, must keep grouping and
    // source maps working; a real token in a tag or message is still redacted.
    const name = `npm_${'a1B2'.repeat(9)}`;
    const path = `/work/node_modules/${name}/index.js`;
    const otherPath = `/work/${name}/cli.js`;
    const secret = 'notARealProjectToken';
    const logger = log.createLogger();
    logger.setSecrets([secret]);
    onTestFinished(() => logger.setSecrets([]));

    const actual = filterErrorEvent({
      type: undefined,
      release: `${name}@${secret}`,
      dist: name,
      fingerprint: ['bail', name, secret],
      tags: { index_url: `ftp://localhost/${name}` },
      contexts: { env: { url: `ftp://localhost/${name}` } },
      exception: {
        values: [
          { value: 'no stack' },
          {
            value: `failed in ${name}`,
            stacktrace: {
              frames: [
                { filename: path, abs_path: `${path}?${secret}`, function: name, lineno: 1 },
                { filename: otherPath, context_line: `const token = '${name}';` },
              ],
            },
          },
        ],
      },
    });

    expect(actual).toMatchObject({
      release: `${name}@<redacted>`,
      dist: name,
      fingerprint: ['bail', name, '<redacted>'],
      tags: { index_url: 'ftp://localhost/<redacted>' },
      contexts: { env: { url: 'ftp://localhost/<redacted>' } },
      exception: {
        values: [
          { value: 'no stack' },
          {
            value: 'failed in <redacted>',
            stacktrace: {
              frames: [
                { filename: path, abs_path: `${path}?<redacted>`, function: '<redacted>' },
                { filename: otherPath, context_line: "const token = '<redacted>';" },
              ],
            },
          },
        ],
      },
    });
  });

  it('leaves other errors and fingerprints set at capture to the default grouping', () => {
    const gitError = execaError({ command: 'git ls-files', exitCode: 137 });
    expect(fingerprintOf(new Error('git ls-files failed'))).toBeUndefined();
    expect(fingerprintOf({ command: 'git ls-files', exitCode: 137 })).toBeUndefined();
    expect(fingerprintOf(execaError({ command: 'yarn install', exitCode: 1 }))).toBeUndefined();
    expect(fingerprintOf(gitError, { fingerprint: ['bail'] } as Sentry.ErrorEvent)).toEqual([
      'bail',
    ]);
  });
});

describe('filterBreadcrumb', () => {
  it('does nothing with non-console breadcrumbs', () => {
    const breadcrumb = { category: 'http', message: blueMessage } as Sentry.Breadcrumb;
    const actual = filterBreadcrumb(breadcrumb);
    expect(actual).toBe(breadcrumb);
  });

  it('removes ANSI from console breadcrumb messages', () => {
    const actual = filterBreadcrumb({
      category: 'console',
      message: blueMessage,
    });
    expect(actual?.message).toBe('message');
  });

  it('returns null for empty console breadcrumbs', () => {
    const actual = filterBreadcrumb({
      category: 'console',
      message: '',
    });
    expect(actual).toBeNull();
  });
});

// Reads the options a fresh import passes to `Sentry.init`, without starting a client that would
// send sessions. Published releases are built with SENTRY_ENVIRONMENT=production.
const initOptions = async (variables: Record<string, string | undefined>) => {
  const init = vi.fn();
  vi.resetModules();
  vi.doMock('@sentry/node', () => ({ ...Sentry, init }));
  // Reuse the logger, which adds a process listener each time it loads.
  vi.doMock('./lib/log', () => log);
  for (const [name, value] of Object.entries(variables)) vi.stubEnv(name, value);
  onTestFinished(() => {
    vi.doUnmock('@sentry/node');
    vi.doUnmock('./lib/log');
    vi.unstubAllEnvs();
  });
  await import('./errorMonitoring');
  const { enabled, environment } = init.mock.calls[0][0];
  return { enabled, environment };
};

describe('Sentry.init', () => {
  const release = { SENTRY_ENVIRONMENT: 'production', DISABLE_ERROR_MONITORING: undefined };

  it.each([undefined, 'https://chromatic.com', 'https://acme.chromatic.com/'])(
    'reports a published release to production Chromatic (%s) as production',
    async (CHROMATIC_INDEX_URL) => {
      expect(await initOptions({ ...release, CHROMATIC_INDEX_URL })).toEqual({
        enabled: true,
        environment: 'production',
      });
    }
  );

  it.each([
    'https://index.staging-chromatic.com',
    'https://index.dev-chromatic.com',
    'https://chromatic-www-pr-1234.herokuapp.com',
    'http://127.0.0.1:9',
    'https://chromatic.com.example.org',
    'index',
    '',
  ])('turns Sentry off for a published release pointed at %j', async (CHROMATIC_INDEX_URL) => {
    expect(await initOptions({ ...release, CHROMATIC_INDEX_URL })).toEqual({
      enabled: false,
      environment: 'development',
    });
  });

  it('turns Sentry off for a development build, even against production Chromatic', async () => {
    const development = { ...release, SENTRY_ENVIRONMENT: 'development' };
    expect(await initOptions(development)).toEqual({ enabled: false, environment: 'development' });
    // Only `false` opts in.
    expect(await initOptions({ ...development, DISABLE_ERROR_MONITORING: '0' })).toEqual({
      enabled: false,
      environment: 'development',
    });
  });

  it('reports our own runs with DISABLE_ERROR_MONITORING=false, as development', async () => {
    const optIn = { DISABLE_ERROR_MONITORING: 'false' };
    expect(await initOptions({ ...release, ...optIn, SENTRY_ENVIRONMENT: 'development' })).toEqual({
      enabled: true,
      environment: 'development',
    });
    expect(
      await initOptions({ ...release, ...optIn, CHROMATIC_INDEX_URL: 'http://127.0.0.1:9' })
    ).toEqual({ enabled: true, environment: 'development' });
  });

  it('turns Sentry off for a customer run with DISABLE_ERROR_MONITORING=true', async () => {
    expect(
      await initOptions({
        ...release,
        DISABLE_ERROR_MONITORING: 'true',
        CHROMATIC_INDEX_URL: undefined,
      })
    ).toEqual({ enabled: false, environment: 'production' });
  });
});
