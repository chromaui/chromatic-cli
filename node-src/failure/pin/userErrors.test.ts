/**
 * Pins the plain `Error`s a user's project, options or CI cause, which exit 255, print the debug box
 * and reach Sentry today. The failure policy's 2d (CAP-6315) throws them as user failures instead,
 * so these rows flip to no event and no box, and keep exit 255.
 */
import './environment';
import '../../errorMonitoring';

import AdmZip from 'adm-zip';
import path from 'path';
import { describe, expect, it, vi } from 'vitest';

import type { Context } from '../../types';
import { git } from './__fixtures__/project';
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

// Keeps the machine's git config, such as an email, out of what the CLI reads.
const NO_GIT_CONFIG = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };

const STORYBOOK = {
  'storybook-static/iframe.html': '<html></html>',
  'storybook-static/index.html': '<html></html>',
};

// What the steps before prepare would have set, for a build that asked for TurboSnap.
const beforePrepare = (ctx: Context, browsers = ['chrome']) => {
  afterGitInfo(ctx, { changedFiles: ['src/Button.tsx'] });
  ctx.storybook = { configDir: '.storybook', projectRoot: process.cwd() } as Context['storybook'];
  ctx.announcedBuild = { id: 'build-id', number: 1, browsers } as Context['announcedBuild'];
  ctx.turboSnap = {};
};

// What the steps before prepare would have set for a prebuilt React Native app.
const beforeNativePrepare = (ctx: Context, browser: string) => {
  beforePrepare(ctx, [browser]);
  ctx.isReactNativeApp = true;
  ctx.turboSnap = undefined;
  ctx.sourceDir = path.resolve('prebuilt');
};

/**
 * A prebuilt Android app whose `storybook.apk` holds these entries.
 *
 * @param entries The paths in the zip file.
 *
 * @returns The row.
 */
const androidApp = (...entries: string[]): BuildRow => ({
  steps: ['prepare'],
  files: { 'prebuilt/manifest.json': '{}' },
  prepare: (ctx) => {
    beforeNativePrepare(ctx, 'android');
    const zip = new AdmZip();
    for (const entry of entries) zip.addFile(entry, Buffer.from('data'));
    zip.writeZip('prebuilt/storybook.apk');
  },
});

/**
 * A prebuilt iOS app whose `Info.plist` holds these keys.
 *
 * @param keys The plist's keys and values, as XML.
 *
 * @returns The row.
 */
const iosApp = (keys: string): BuildRow => ({
  steps: ['prepare'],
  files: {
    'prebuilt/manifest.json': '{}',
    'prebuilt/storybook.app/Info.plist': `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>${keys}</dict></plist>`,
  },
  prepare: (ctx) => beforeNativePrepare(ctx, 'ios'),
});

/**
 * A plain `Error` that reaches Sentry today.
 *
 * @param thrown The error's message, or a pattern for it.
 * @param type Sentry's title for it, when it isn't `Error`.
 *
 * @returns The outcome.
 */
const reported = (thrown: string | RegExp, type = 'Error'): Outcome => ({
  thrown: typeof thrown === 'string' ? thrown : expect.stringMatching(thrown),
  exitCode: 255,
  sentry: [type],
  print: 'box',
  onTaskError: true,
});

describe('user-caused plain Errors that 2d turns into user failures', () => {
  it.each<[string, BuildRow, Outcome]>([
    [
      'auth: a user token without a project ID or project token',
      { steps: ['auth'], token: false, options: { userToken: 'user-token' } },
      reported(/^Error: .*project token/i),
    ],
    [
      'gitInfo: CI in a repository with one commit (Found only one commit)',
      { steps: ['gitInfo'], repository: true, variables: { CI: 'true' } },
      reported(/^Error: .*only one commit/i),
    ],
    [
      'gitInfo: a GitHub pull_request run without GITHUB_HEAD_REF or GITHUB_SHA',
      {
        steps: ['gitInfo'],
        repository: true,
        variables: { GITHUB_EVENT_NAME: 'pull_request', CI: 'true' },
        prepare: (_, directory) => git(directory, 'commit', '--allow-empty', '--message', 'Two'),
      },
      reported(/^Error: /),
    ],
    [
      'gitInfo: a GitHub pull_request run from a fork',
      {
        steps: ['gitInfo'],
        repository: true,
        variables: {
          GITHUB_EVENT_NAME: 'pull_request',
          GITHUB_SHA: 'abc',
          GITHUB_HEAD_REF: 'main',
          GITHUB_BASE_REF: 'main',
        },
        prepare: (_, directory) => git(directory, 'commit', '--allow-empty', '--message', 'Two'),
      },
      reported(/^Error: /),
    ],
    [
      'gitInfo: a Travis pull request without its PR variables',
      {
        steps: ['gitInfo'],
        repository: true,
        variables: { TRAVIS_EVENT_TYPE: 'pull_request' },
        prepare: (_, directory) => git(directory, 'commit', '--allow-empty', '--message', 'Two'),
      },
      reported(/^Error: /),
    ],
    [
      'gitInfo: a local build in a repository with no user.email',
      {
        steps: ['gitInfo'],
        repository: true,
        options: { isLocalBuild: true },
        variables: NO_GIT_CONFIG,
        prepare: (_, directory) => git(directory, 'commit', '--allow-empty', '--message', 'Two'),
      },
      reported(/^Error: /),
    ],
    [
      'prepare: a --storybook-build-dir that does not exist',
      {
        steps: ['prepare'],
        prepare: (ctx) => {
          beforePrepare(ctx);
          ctx.sourceDir = path.resolve('missing');
        },
      },
      reported(/^Error: Invalid Storybook build at /),
    ],
    [
      'prepare: a build directory without iframe.html',
      {
        steps: ['prepare'],
        files: { 'storybook-static/index.html': '<html></html>' },
        prepare: (ctx) => {
          beforePrepare(ctx);
          ctx.sourceDir = path.resolve('storybook-static');
        },
      },
      reported(/^Error: Invalid Storybook build at /),
    ],
    [
      'prepare: --only-changed without preview-stats.json',
      {
        steps: ['prepare'],
        repository: true,
        files: STORYBOOK,
        prepare: (ctx) => {
          beforePrepare(ctx);
          ctx.sourceDir = path.resolve('storybook-static');
        },
      },
      reported(/^Error: /),
    ],
    [
      'prepare: a React Native storybook.apk that is not a zip file',
      {
        steps: ['prepare'],
        files: {
          'prebuilt/manifest.json': '{}',
          'prebuilt/storybook.apk': 'not a zip',
        },
        prepare: (ctx) => {
          beforePrepare(ctx, ['android']);
          ctx.isReactNativeApp = true;
          ctx.turboSnap = undefined;
          ctx.sourceDir = path.resolve('prebuilt');
        },
      },
      reported(/^Error: /),
    ],
    [
      'build: a React Native project without its Storybook config directory',
      {
        steps: ['build'],
        argv: ['--storybook-build-dir', 'prebuilt'],
        files: { 'prebuilt/storybook.apk': '' },
        prepare: (ctx) => {
          beforePrepare(ctx, ['android']);
          ctx.isReactNativeApp = true;
        },
      },
      reported(/^Error: React Native Storybook config directory not found/),
    ],
    [
      'prepare: an Android App Bundle named storybook.apk',
      androidApp('BundleConfig.pb', 'base/manifest/AndroidManifest.xml'),
      reported(/^Error: Your storybook.apk is an Android App Bundle/),
    ],
    [
      'prepare: a storybook.apk without resources.arsc',
      androidApp('AndroidManifest.xml'),
      reported(/^Error: .*it has no resources.arsc/),
    ],
    [
      'prepare: a storybook.apk whose native libraries have no x86_64 build',
      androidApp('AndroidManifest.xml', 'resources.arsc', 'lib/arm64-v8a/libapp.so'),
      reported(/^Error: .*does not include x86_64 support/),
    ],
    [
      'prepare: a storybook.app built for devices, not the simulator',
      iosApp('<key>CFBundleSupportedPlatforms</key><array><string>iPhoneOS</string></array>'),
      reported(/^Error: .*built for iPhoneOS, not the iOS simulator/),
    ],
    [
      'prepare: a storybook.app that runs only on iPad',
      iosApp('<key>UIDeviceFamily</key><array><integer>2</integer></array>'),
      reported(/^Error: .*supports iPad but not iPhone/),
    ],
    [
      'initialize: @storybook/react-native older than 9.0.0',
      {
        steps: ['initialize'],
        files: {
          'node_modules/@storybook/react-native/package.json': JSON.stringify({
            name: '@storybook/react-native',
            version: '8.0.0',
          }),
        },
        index: {
          AnnounceBuildMutation: {
            data: {
              announceBuild: {
                id: 'build-id',
                number: 1,
                browsers: ['android'],
                reportToken: 'report-token',
                features: { isReactNativeApp: true },
                app: { id: 'app-id', isOnboarding: false },
              },
            },
          },
        },
        prepare: (ctx) => {
          afterGitInfo(ctx);
          ctx.storybook = { projectRoot: process.cwd() } as Context['storybook'];
        },
      },
      reported(/^Error: .*Unsupported Storybook React Native version/),
    ],
  ])('%s', async (_, row, expected) => {
    expect(await runBuild(row)).toEqual(expected);
  });
});
