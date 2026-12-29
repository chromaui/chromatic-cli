/**
 * Pins the failures a user's project, options or CI cause that were plain `Error`s until the failure
 * policy's 2d (CAP-6315). They're user failures now: they keep exit 255, print their message without
 * the debug box, and send no Sentry event.
 */
import './environment';
import '../../errorMonitoring';

import AdmZip from 'adm-zip';
import { mkdirSync } from 'fs';
import path from 'path';
import { describe, expect, it, vi } from 'vitest';

import type { Context } from '../../types';
import { git } from './__fixtures__/project';
import { afterGitInfo, type BuildRow, inProject, type Outcome, runBuild } from './run';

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
  ctx.announcedBuild = {
    id: 'build-id',
    number: 1,
    browsers,
    app: { id: 'app-id' },
  } as Context['announcedBuild'];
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

/** A React Native build whose manifest step runs `body` in a stand-in buildIndex. */
const reactNativeIndexing = (body: string): BuildRow => ({
  steps: ['build'],
  argv: ['--storybook-build-dir', 'prebuilt'],
  files: {
    'prebuilt/storybook.apk': '',
    '.rnstorybook/main.js': '',
    'node_modules/@storybook/react-native/package.json': JSON.stringify({
      name: '@storybook/react-native',
      exports: { './node': './node.js' },
    }),
    'node_modules/@storybook/react-native/node.js': `exports.buildIndex = async () => { ${body} };`,
  },
  prepare: (ctx) => {
    beforePrepare(ctx, ['android']);
    ctx.isReactNativeApp = true;
  },
});

// A user's failure: it exits 255, and its message prints instead of the debug box or a Sentry event.
const FAILED_BY_USER: Outcome = {
  thrown: expect.stringMatching(/^TaskFailure: /),
  exitCode: 255,
  sentry: [],
  print: 'task',
  onTaskError: true,
};

/**
 * What a run prints with `--log-level error`, which is all a terminal shows of a failed step besides
 * its title, now that a user's failure prints no debug box.
 *
 * @param row The failure path.
 *
 * @returns What printed.
 */
const printedErrors = async (row: BuildRow) => {
  const { run } = await import('../../index');
  const token = row.token === false ? [] : ['--project-token', 'chpt_pin'];
  const argv = [...token, ...(row.argv ?? []), '--log-level', 'error'];
  const { lines } = await inProject(row, () => run({ argv, options: row.options }));
  return lines.join('\n');
};

describe('user-caused failures', () => {
  it.each<[string, BuildRow, RegExp]>([
    [
      'auth: a user token without a project ID or project token',
      { steps: ['auth'], token: false, options: { userToken: 'user-token' } },
      /Missing project token/,
    ],
    [
      'gitInfo: CI in a repository with one commit (Found only one commit)',
      { steps: ['gitInfo'], repository: true, variables: { CI: 'true' } },
      /Found only one commit/,
    ],
    [
      'gitInfo: --ci without CI in a repository with one commit (Found only one commit)',
      { steps: ['gitInfo'], repository: true, argv: ['--ci'] },
      /Found only one commit/,
    ],
    [
      // --no-ci overrides only the CI variable. A provider env-ci finds by its own variables counts.
      'gitInfo: --no-ci in a Jenkins job with one commit (Found only one commit)',
      {
        steps: ['gitInfo'],
        repository: true,
        argv: ['--no-ci'],
        variables: { JENKINS_URL: 'https://ci.example.com/' },
      },
      /Found only one commit/,
    ],
    [
      'gitInfo: a GitHub pull_request run without GITHUB_HEAD_REF or GITHUB_SHA',
      {
        steps: ['gitInfo'],
        repository: true,
        variables: { GITHUB_EVENT_NAME: 'pull_request', CI: 'true' },
        prepare: (_, directory) => git(directory, 'commit', '--allow-empty', '--message', 'Two'),
      },
      /Missing GitHub environment variable/,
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
      /Cross-fork PR builds unsupported/,
    ],
    [
      'gitInfo: a Travis pull request without its PR variables',
      {
        steps: ['gitInfo'],
        repository: true,
        variables: { TRAVIS_EVENT_TYPE: 'pull_request' },
        prepare: (_, directory) => git(directory, 'commit', '--allow-empty', '--message', 'Two'),
      },
      /Missing Travis environment variable/,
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
      /Failed to find the current git user's email/,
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
      /Invalid Storybook build at .*missing/,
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
      /Invalid Storybook build at .*storybook-static/,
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
      /TurboSnap requires a stats file/,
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
      /could not be read as an APK/,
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
      /React Native Storybook config directory not found/,
    ],
    [
      "build: a React Native story file Storybook's CSF parser rejects",
      reactNativeIndexing(`throw new Error('Unknown include/exclude: [object Object]')`),
      /Storybook couldn't index your stories: Unknown include\/exclude/,
    ],
    [
      'build: a prebuilt React Native directory whose manifest.json is a folder',
      {
        steps: ['build', 'prepare'],
        argv: ['--storybook-build-dir', 'prebuilt'],
        files: { 'prebuilt/storybook.apk': 'data' },
        prepare: (ctx) => {
          beforePrepare(ctx, ['android']);
          ctx.isReactNativeApp = true;
          ctx.turboSnap = undefined;
          mkdirSync('prebuilt/manifest.json');
        },
      },
      /Missing files:\n {2}→ manifest\.json/,
    ],
    [
      'prepare: an Android App Bundle named storybook.apk',
      androidApp('BundleConfig.pb', 'base/manifest/AndroidManifest.xml'),
      /Your storybook.apk is an Android App Bundle/,
    ],
    [
      'prepare: a storybook.apk without resources.arsc',
      androidApp('AndroidManifest.xml'),
      /it has no resources.arsc/,
    ],
    [
      'prepare: a storybook.apk whose native libraries have no x86_64 build',
      androidApp('AndroidManifest.xml', 'resources.arsc', 'lib/arm64-v8a/libapp.so'),
      /does not include x86_64 support/,
    ],
    [
      'prepare: a storybook.app built for devices, not the simulator',
      iosApp('<key>CFBundleSupportedPlatforms</key><array><string>iPhoneOS</string></array>'),
      /built for iPhoneOS, not the iOS simulator/,
    ],
    [
      'prepare: a storybook.app that runs only on iPad',
      iosApp('<key>UIDeviceFamily</key><array><integer>2</integer></array>'),
      /supports iPad but not iPhone/,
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
      /Unsupported Storybook React Native version/,
    ],
  ])('%s', async (_, row, message) => {
    expect(await runBuild(row)).toEqual(FAILED_BY_USER);
    expect(await printedErrors(row)).toMatch(message);
  });

  it.each([
    [
      "Storybook's own error, which the CLI's config path can cause",
      `throw Object.assign(new Error('No configuration files have been found'), { name: 'MainFileMissingError', fromStorybook: true })`,
      'MainFileMissingError',
    ],
    [
      'a TypeError, which a wrong argument from the CLI causes',
      `const { configPath } = undefined`,
      'TypeError',
    ],
  ])("React Native's buildIndex failing with %s is still reported", async (_, body, sentry) => {
    expect(await runBuild(reactNativeIndexing(body))).toMatchObject({
      exitCode: 255,
      sentry: [sentry],
      print: 'box',
    });
  });

  it('--no-ci with CI set lets a repository with one commit through gitInfo', async () => {
    // --skip ends the build in gitInfo, once it has passed the one-commit check. A CI provider in
    // the machine's own variables, such as JENKINS_URL, would still count, so blank all but what git
    // and the test runner need.
    const machine = Object.keys(process.env).filter(
      (name) => !/^(PATH|HOME|TMPDIR|NODE_ENV|VITEST\w*|GIT_\w+)$/.test(name)
    );
    const row: BuildRow = {
      steps: ['gitInfo'],
      repository: true,
      argv: ['--no-ci', '--skip'],
      variables: { ...Object.fromEntries(machine.map((name) => [name, ''])), CI: 'true' },
      index: { SkipBuildMutation: { data: { skipBuild: true } } },
    };
    expect(await runBuild(row)).toEqual({
      exitCode: 0,
      sentry: [],
      print: 'nothing',
      onTaskError: false,
    });
  });
});
