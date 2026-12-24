// Registers the mocks before `.` loads the modules they replace, so it stays the first import.
import './__fixtures__/runMocks';

import { expect, it } from 'vitest';

import { runAll } from '.';
import { getBranch, getCommit, getContext } from './__fixtures__/runHarness';

const expectSkipNoProjectToken = (ctx: ReturnType<typeof getContext>) => {
  expect(ctx.exitCode).toBe(0);
  expect(ctx.testLogger.warnings[0]).toMatch(
    /Skipping Chromatic build locally because --skip is enabled, but no project token was available, so no build was reported to Chromatic. This may leave the Chromatic GitHub checks pending./
  );
  expect(ctx.testLogger.errors).toEqual([]);
};

// Each way CI can hand the CLI no project token. $T is an unset or empty secret, and argv is what
// the shell passes after expanding it, so an unquoted $T leaves a bare flag.
export const NO_PROJECT_TOKEN: [way: string, argv: string[], env?: string][] = [
  ['env empty', [], ''],
  ['env unset', [], undefined],
  ['--project-token=$T', ['--project-token=']],
  ['--project-token "$T"', ['--project-token', '']],
  ['--project-token $T', ['--project-token']],
  ['-t=$T', ['-t=']],
  ['-t "$T"', ['-t', '']],
  ['-t $T', ['-t']],
];

// The ways above with other flags, putting a token flag both before and after them, because a bare
// flag reads differently at the end of argv.
const withoutProjectToken = (...flagSets: string[][]) =>
  flagSets.flatMap((flags) =>
    NO_PROJECT_TOKEN.flatMap(([way, token, environmentToken]) =>
      token.length > 0 && flags.length > 0
        ? [
            {
              way: `${way} before ${flags.join(' ')}`,
              argv: [...token, ...flags],
              env: environmentToken,
            },
            {
              way: `${way} after ${flags.join(' ')}`,
              argv: [...flags, ...token],
              env: environmentToken,
            },
          ]
        : [
            {
              way: [way, ...flags].join(' with '),
              argv: [...flags, ...token],
              env: environmentToken,
            },
          ]
    )
  );

const DEPENDABOT = 'dependabot/npm-and-yarn/storybook-8';
const SKIP_DEPENDABOT = [['--skip=dependabot/**'], ['--skip', 'dependabot/**']];

it.each(withoutProjectToken([]))('fails on missing project token ($way)', async ({ argv, env }) => {
  const ctx = getContext(argv);
  ctx.env.CHROMATIC_PROJECT_TOKEN = env;
  await runAll(ctx);
  expect(ctx.exitCode).toBe(254);
  expect(ctx.testLogger.errors[0]).toMatch(/Missing project token/);
});

it.each(withoutProjectToken(['--skip']))(
  'returns 0 with a warning when skip is enabled and project token is missing ($way)',
  async ({ argv, env }) => {
    const ctx = getContext(argv);
    ctx.env.CHROMATIC_PROJECT_TOKEN = env;
    await runAll(ctx);
    expectSkipNoProjectToken(ctx);
  }
);

it.each(withoutProjectToken(...SKIP_DEPENDABOT))(
  'returns 0 with a warning when skip matches the current branch and project token is missing ($way)',
  async ({ argv, env }) => {
    getBranch.mockResolvedValue(DEPENDABOT);
    const ctx = getContext(argv);
    ctx.env.CHROMATIC_PROJECT_TOKEN = env;
    await runAll(ctx);
    expectSkipNoProjectToken(ctx);
  }
);

// The branch can also come from a flag or the environment, and then git's branch doesn't count.
const namedBranch = (
  branch: string
): [way: string, argv: string[], env?: Record<string, string>][] => [
  ['--branch-name <branch>', ['--branch-name', branch]],
  ['--branch-name=<branch>', [`--branch-name=${branch}`]],
  ['CHROMATIC_BRANCH', [], { CHROMATIC_SHA: 'commit', CHROMATIC_BRANCH: branch }],
];

it.each(namedBranch(DEPENDABOT))(
  'returns 0 with a warning when skip matches the branch from %s but not git, and project token is missing',
  async (_way, argv, variables) => {
    getBranch.mockResolvedValue('feature/my-branch');
    Object.assign(process.env, variables);
    const ctx = getContext(['--skip=dependabot/**', ...argv]);
    ctx.env.CHROMATIC_PROJECT_TOKEN = '';
    await runAll(ctx);
    expectSkipNoProjectToken(ctx);
  }
);

it.each(namedBranch('feature/my-branch'))(
  'fails on missing project token when skip matches git but not the branch from %s',
  async (_way, argv, variables) => {
    getBranch.mockResolvedValue(DEPENDABOT);
    Object.assign(process.env, variables);
    const ctx = getContext(['--skip=dependabot/**', ...argv]);
    ctx.env.CHROMATIC_PROJECT_TOKEN = '';
    await runAll(ctx);
    expect(ctx.exitCode).toBe(254);
    expect(ctx.testLogger.errors[0]).toMatch(/Missing project token/);
  }
);

it.each(withoutProjectToken(...SKIP_DEPENDABOT))(
  'fails on missing project token when skip does not match the current branch ($way)',
  async ({ argv, env }) => {
    getBranch.mockResolvedValue('feature/my-branch');
    const ctx = getContext(argv);
    ctx.env.CHROMATIC_PROJECT_TOKEN = env;
    await runAll(ctx);
    expect(ctx.exitCode).toBe(254);
    expect(ctx.testLogger.errors[0]).toMatch(/Missing project token/);
  }
);

it.each(withoutProjectToken(...SKIP_DEPENDABOT))(
  'fails on missing project token when branch lookup fails during skip preflight ($way)',
  async ({ argv, env }) => {
    // git's branch matches, so only the failed lookup stops the skip.
    getBranch.mockResolvedValue(DEPENDABOT);
    getCommit.mockRejectedValue(new Error('git failed'));
    const ctx = getContext(argv);
    ctx.env.CHROMATIC_PROJECT_TOKEN = env;
    await runAll(ctx);
    expect(ctx.exitCode).toBe(254);
    expect(ctx.testLogger.errors[0]).toMatch(/Missing project token/);
  }
);
