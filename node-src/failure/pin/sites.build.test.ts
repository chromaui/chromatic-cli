/**
 * Pins each failure the build step throws for real: a Storybook or E2E build command that fails or
 * times out, a missing E2E package, and a React Native build.
 */
import './environment';
import '../../errorMonitoring';

import { describe, expect, it, vi } from 'vitest';

import type { Context } from '../../types';
import { afterGitInfo, type BuildRow, type Outcome, runBuild } from './run';

vi.mock('@sentry/node', (importOriginal) =>
  import('./sentry').then((pin) => pin.recordingSentry(importOriginal))
);
vi.mock('node-fetch', (importOriginal) =>
  import('./run').then((pin) => pin.fakeIndex(importOriginal))
);
vi.mock('../../renderer/steps', (importOriginal) =>
  import('./run').then((pin) => pin.rowSteps(importOriginal))
);
vi.mock('../../lib/checkForUpdates', () => ({ default: vi.fn() }));

// Build commands run without a shell, so they hold no quotes.
const exitWith = (code: number) => `node --eval process.exit(${code})`;

// What storybookInfo and initialize would have set.
const beforeBuild = (ctx: Context, browsers = ['chrome']) => {
  afterGitInfo(ctx);
  ctx.storybook = { projectRoot: process.cwd() } as Context['storybook'];
  ctx.announcedBuild = {
    id: 'build-id',
    number: 1,
    browsers,
    app: { id: 'app-id' },
  } as Context['announcedBuild'];
};

const reactNative =
  (browsers: string[]) =>
  (ctx: Context): void => {
    beforeBuild(ctx, browsers);
    ctx.isReactNativeApp = true;
  };

const userFailure = (thrown: string | RegExp, exitCode: number): Outcome => ({
  thrown: typeof thrown === 'string' ? thrown : expect.stringMatching(thrown),
  exitCode,
  sentry: [],
  print: 'task',
  onTaskError: true,
});

describe('failures the build step throws', () => {
  it.each<[string, BuildRow, Outcome]>([
    [
      'a Storybook build command that fails',
      {
        steps: ['build'],
        argv: ['--build-command', exitWith(1), '--output-dir', 'out'],
        prepare: (ctx) => beforeBuild(ctx),
      },
      userFailure(`TaskFailure: Command failed: ${exitWith(1)} `, 105),
    ],
    [
      'a Storybook build command that times out',
      {
        steps: ['build'],
        argv: ['--build-command', 'node --eval setTimeout(()=>{},60000)', '--output-dir', 'out'],
        prepare: (ctx) => {
          beforeBuild(ctx);
          ctx.env = { ...ctx.env, STORYBOOK_BUILD_TIMEOUT: 200 };
        },
      },
      userFailure(/^TaskFailure: Command timed out: /, 106),
    ],
    [
      'an E2E build command that fails',
      {
        steps: ['build'],
        argv: ['--vitest', '--build-command', exitWith(1), '--output-dir', 'out'],
        prepare: (ctx) => beforeBuild(ctx),
      },
      userFailure(`TaskFailure: Command failed: ${exitWith(1)} `, 51),
    ],
    [
      'an E2E build command that is not found (exit 127)',
      {
        steps: ['build'],
        argv: ['--vitest', '--build-command', exitWith(127), '--output-dir', 'out'],
        prepare: (ctx) => beforeBuild(ctx),
      },
      userFailure(`TaskFailure: Command failed: ${exitWith(127)} `, 210),
    ],
    [
      'an E2E build without its @chromatic-com package installed',
      { steps: ['build'], argv: ['--vitest'], prepare: (ctx) => beforeBuild(ctx) },
      userFailure(/^TaskFailure: .*@chromatic-com\/vitest/, 210),
    ],
    [
      'a React Native build with neither android nor ios to build',
      { steps: ['build'], prepare: reactNative(['chrome']) },
      userFailure(/^TaskFailure: /, 105),
    ],
    [
      'a React Native Android build command that fails',
      {
        steps: ['build'],
        options: { reactNative: { androidBuildCommand: exitWith(1) } },
        prepare: reactNative(['android']),
      },
      userFailure(/^TaskFailure: Build failed, see logs at /, 105),
    ],
    [
      'a React Native manifest whose excludeStoryIds exclude every story',
      {
        steps: ['build'],
        argv: ['--storybook-build-dir', 'prebuilt'],
        options: { reactNative: { excludeStoryIds: ['*'] } },
        files: {
          'prebuilt/storybook.apk': '',
          '.rnstorybook/main.ts': '',
          'node_modules/@storybook/react-native/package.json': JSON.stringify({
            name: '@storybook/react-native',
            exports: { './node': './node.mjs' },
          }),
          'node_modules/@storybook/react-native/node.mjs': `export const buildIndex = () => ({
            entries: {
              'button--primary': {
                type: 'story', id: 'button--primary', name: 'Primary', title: 'Button',
                importPath: './Button.stories.tsx',
              },
            },
          });`,
        },
        prepare: reactNative(['android']),
      },
      userFailure('TaskFailure: All stories were excluded by reactNative.excludeStoryIds', 4),
    ],
  ])('%s', async (_, row, expected) => {
    expect(await runBuild(row)).toEqual(expected);
  });
});
