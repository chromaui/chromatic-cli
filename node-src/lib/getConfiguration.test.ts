import { PathLike } from 'fs';
import path from 'path';
import { describe, expect, it, vi } from 'vitest';

import { mockedExistsSync, mockedReadFile } from './__fixtures__/mockedConfigFile';
import { findConfigFile, getConfiguration } from './getConfiguration';

vi.mock('fs');

it('reads basic JSON configuration successfully', async () => {
  mockedReadFile.mockReturnValue(
    JSON.stringify({
      $schema: 'https://www.chromatic.com/config-file.schema.json',
      projectId: 'project-id',
      projectToken: 'project-token',

      onlyChanged: 'only-changed',
      traceChanged: 'expanded',
      onlyStoryFiles: ['only-story-files'],
      onlyStoryNames: ['only-story-names'],
      untraced: ['untraced'],
      externals: ['externals'],
      debug: true,
      diagnosticsFile: 'diagnostics-file',
      fileHashing: true,
      junitReport: 'junit-report',
      zip: true,
      autoAcceptChanges: 'auto-accept-changes',
      exitZeroOnChanges: 'exit-zero-on-changes',
      exitOnceUploaded: 'exit-once-uploaded',
      ignoreLastBuildOnBranch: 'ignore-last-build-on-branch',

      buildScriptName: 'build-script-name',
      outputDir: 'output-dir',
      skip: 'skip',
      skipUpdateCheck: false,

      storybookBuildDir: 'storybook-build-dir',
      storybookBaseDir: 'storybook-base-dir',
      storybookConfigDir: 'storybook-config-dir',
      storybookLogFile: 'storybook-log-file',
      logFile: 'log-file',
      uploadMetadata: true,
    })
  );

  expect(await getConfiguration()).toEqual({
    $schema: 'https://www.chromatic.com/config-file.schema.json',
    configFile: 'chromatic.config.json',
    projectId: 'project-id',
    projectToken: 'project-token',

    onlyChanged: 'only-changed',
    traceChanged: 'expanded',
    onlyStoryFiles: ['only-story-files'],
    onlyStoryNames: ['only-story-names'],
    untraced: ['untraced'],
    externals: ['externals'],
    debug: true,
    diagnosticsFile: 'diagnostics-file',
    fileHashing: true,
    junitReport: 'junit-report',
    zip: true,
    autoAcceptChanges: 'auto-accept-changes',
    exitZeroOnChanges: 'exit-zero-on-changes',
    exitOnceUploaded: 'exit-once-uploaded',
    ignoreLastBuildOnBranch: 'ignore-last-build-on-branch',

    buildScriptName: 'build-script-name',
    outputDir: 'output-dir',
    skip: 'skip',
    skipUpdateCheck: false,

    storybookBuildDir: 'storybook-build-dir',
    storybookBaseDir: 'storybook-base-dir',
    storybookConfigDir: 'storybook-config-dir',
    storybookLogFile: 'storybook-log-file',
    logFile: 'log-file',
    uploadMetadata: true,
  });
});

it('reads JSON5 configuration successfully', async () => {
  mockedReadFile.mockReturnValue(`
    {
      "$schema": "https://www.chromatic.com/config-file.schema.json",
      "projectId": "project-id",
      "projectToken": "project-token",
      "onlyChanged": "only-changed",
      "traceChanged": "expanded",
      "onlyStoryFiles": [
          "only-story-files"
      ],
      "onlyStoryNames": [
          "only-story-names"
      ],
      "untraced": [
          "untraced"
      ],
      "externals": [
          "externals"
      ],
      // This is a comment in a json file
      "debug": true,
      "diagnosticsFile": "diagnostics-file",
      "fileHashing": true,
      "junitReport": "junit-report",
      "zip": true,
      "autoAcceptChanges": "auto-accept-changes",
      "exitZeroOnChanges": "exit-zero-on-changes",
      "exitOnceUploaded": "exit-once-uploaded",
      "ignoreLastBuildOnBranch": "ignore-last-build-on-branch",
      "buildScriptName": "build-script-name",
      "outputDir": "output-dir",
      "skip": "skip",
      "skipUpdateCheck": false,
      "storybookBuildDir": "storybook-build-dir",
      "storybookBaseDir": "storybook-base-dir",
      "storybookConfigDir": "storybook-config-dir",
      "storybookLogFile": "storybook-log-file",
      "logFile": "log-file",
      "uploadMetadata": true
    }
  `);

  expect(await getConfiguration()).toEqual({
    $schema: 'https://www.chromatic.com/config-file.schema.json',
    configFile: 'chromatic.config.json',
    projectId: 'project-id',
    projectToken: 'project-token',

    onlyChanged: 'only-changed',
    traceChanged: 'expanded',
    onlyStoryFiles: ['only-story-files'],
    onlyStoryNames: ['only-story-names'],
    untraced: ['untraced'],
    externals: ['externals'],
    debug: true,
    diagnosticsFile: 'diagnostics-file',
    fileHashing: true,
    junitReport: 'junit-report',
    zip: true,
    autoAcceptChanges: 'auto-accept-changes',
    exitZeroOnChanges: 'exit-zero-on-changes',
    exitOnceUploaded: 'exit-once-uploaded',
    ignoreLastBuildOnBranch: 'ignore-last-build-on-branch',

    buildScriptName: 'build-script-name',
    outputDir: 'output-dir',
    skip: 'skip',
    skipUpdateCheck: false,

    storybookBuildDir: 'storybook-build-dir',
    storybookBaseDir: 'storybook-base-dir',
    storybookConfigDir: 'storybook-config-dir',
    storybookLogFile: 'storybook-log-file',
    logFile: 'log-file',
    uploadMetadata: true,
  });
});

it('handles other side of union options', async () => {
  mockedReadFile.mockReturnValue(
    JSON.stringify({
      onlyChanged: true,
      traceChanged: true,
      diagnosticsFile: true,
      junitReport: true,
      autoAcceptChanges: true,
      exitZeroOnChanges: true,
      exitOnceUploaded: true,
      skip: true,
      skipUpdateCheck: false,
      storybookLogFile: true,
      logFile: true,
    })
  );

  expect(await getConfiguration()).toEqual({
    configFile: 'chromatic.config.json',
    onlyChanged: true,
    traceChanged: true,
    diagnosticsFile: true,
    junitReport: true,
    autoAcceptChanges: true,
    exitZeroOnChanges: true,
    exitOnceUploaded: true,
    skip: true,
    skipUpdateCheck: false,
    storybookLogFile: true,
    logFile: true,
  });
});

it('returns keys in the order the schema has always listed them', async () => {
  // Diagnostics and callers that write the configuration back keep this order.
  mockedReadFile.mockReturnValue(
    JSON.stringify({ buildScriptName: 'build-storybook', debug: true, onlyChanged: true })
  );

  expect(Object.keys(await getConfiguration())).toEqual([
    'configFile',
    'onlyChanged',
    'debug',
    'buildScriptName',
  ]);
});

describe('findConfigFile', () => {
  it("finds the first default name in another folder, as init and doctor read a package's config", () => {
    const ui = path.join('packages', 'ui');
    const present = new Set([
      path.join(ui, 'chromatic.config.jsonc'),
      path.join(ui, 'chromatic.config.json5'),
    ]);
    mockedExistsSync.mockImplementation((file: PathLike) => present.has(String(file)));

    expect(findConfigFile(ui)).toBe(path.join(ui, 'chromatic.config.jsonc'));
    expect(findConfigFile('packages/app')).toBeUndefined();
  });
});

describe('reactNative config', () => {
  it('accepts a valid reactNative config', async () => {
    mockedReadFile.mockReturnValue(
      JSON.stringify({
        reactNative: {
          iosBuildCommand: 'my-ios-build',
          androidBuildCommand: 'my-android-build',
        },
      })
    );

    expect(await getConfiguration()).toMatchObject({
      reactNative: {
        iosBuildCommand: 'my-ios-build',
        androidBuildCommand: 'my-android-build',
      },
    });
  });

  it('accepts a partial reactNative config', async () => {
    mockedReadFile.mockReturnValue(
      JSON.stringify({
        reactNative: {
          iosBuildCommand: 'my-ios-build',
        },
      })
    );

    expect(await getConfiguration()).toMatchObject({
      reactNative: { iosBuildCommand: 'my-ios-build' },
    });
  });

  it('accepts reactNative.excludeStoryIds', async () => {
    mockedReadFile.mockReturnValue(
      JSON.stringify({ reactNative: { excludeStoryIds: ['button--primary', 'card--*'] } })
    );

    expect(await getConfiguration()).toMatchObject({
      reactNative: { excludeStoryIds: ['button--primary', 'card--*'] },
    });
  });

  it('accepts config without reactNative', async () => {
    mockedReadFile.mockReturnValue(JSON.stringify({ projectId: 'project-id' }));

    const config = await getConfiguration();
    expect(config.reactNative).toBeUndefined();
  });

  it('accepts a configuration containing a gitTimeout', async () => {
    mockedReadFile.mockReturnValue(
      JSON.stringify({
        gitTimeout: 30,
      })
    );

    const config = await getConfiguration();
    expect(config.gitTimeout).toBe(30);
  });

  it('leaves gitTimeout undefined when not specified in config', async () => {
    mockedReadFile.mockReturnValue(JSON.stringify({ projectId: 'project-id' }));

    const config = await getConfiguration();
    expect(config.gitTimeout).toBeUndefined();
  });
});
