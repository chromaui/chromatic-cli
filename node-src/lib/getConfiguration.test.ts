import { existsSync, PathLike, readFileSync } from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { findConfigFile, getConfiguration } from './getConfiguration';

vi.mock('fs');
const mockedReadFile = vi.mocked(readFileSync);
const mockedExistsSync = vi.mocked(existsSync);

beforeEach(() => {
  mockedReadFile.mockReset();
  mockedExistsSync.mockReset();
  // Most tests exercise parsing of an existing default config file
  mockedExistsSync.mockReturnValue(true);
});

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

describe('resolveConfigFileName', () => {
  describe('when only chromatic.config.json exists', () => {
    beforeEach(() => {
      mockedExistsSync.mockImplementation((path: PathLike) => {
        if (path === 'chromatic.config.json') {
          return true;
        }

        return false;
      });
    });

    afterEach(() => {
      mockedExistsSync.mockReset();
    });

    it('reads from chromatic.config.json by default', async () => {
      mockedReadFile
        .mockReturnValue(JSON.stringify({ projectToken: 'json-file-token' }))
        .mockClear();

      await getConfiguration();

      expect(mockedReadFile).toHaveBeenCalledWith('chromatic.config.json', 'utf8');
    });
  });

  describe('if the chromatic.config.jsonc file exists', () => {
    beforeEach(() => {
      mockedExistsSync.mockImplementation((path: PathLike) => {
        if (path === 'chromatic.config.jsonc') {
          return true;
        }

        return false;
      });
    });

    afterEach(() => {
      mockedExistsSync.mockReset();
    });

    it('reads chromatic.config.json', async () => {
      mockedReadFile
        .mockReturnValue(JSON.stringify({ projectToken: 'json-file-token' }))
        .mockClear();

      await getConfiguration();

      expect(mockedReadFile).toHaveBeenCalledWith('chromatic.config.jsonc', 'utf8');

      mockedExistsSync.mockClear();
    });
  });

  describe('if the chromatic.config.json5 file exists', () => {
    beforeEach(() => {
      mockedExistsSync.mockImplementation((path: PathLike) => {
        if (path === 'chromatic.config.json5') {
          return true;
        }

        return false;
      });
    });

    afterEach(() => {
      mockedExistsSync.mockReset();
    });

    it('reads chromatic.config.json5 if it exists', async () => {
      mockedReadFile
        .mockReturnValue(JSON.stringify({ projectToken: 'json-file-token' }))
        .mockClear();

      await getConfiguration();

      expect(mockedReadFile).toHaveBeenCalledWith('chromatic.config.json5', 'utf8');

      mockedExistsSync.mockClear();
    });
  });

  describe('when a config file is specified and a default also exists', () => {
    beforeEach(() => {
      mockedExistsSync.mockImplementation((path: PathLike) => {
        if (path === 'chromatic.config.json') {
          return true;
        }

        return false;
      });
    });

    afterEach(() => {
      mockedExistsSync.mockReset();
    });

    it('can read from that config file', async () => {
      mockedReadFile
        .mockReturnValue(JSON.stringify({ projectToken: 'json-file-token' }))
        .mockClear();
      await getConfiguration('test.file');

      expect(mockedReadFile).toHaveBeenCalledWith('test.file', 'utf8');
      expect(mockedReadFile).not.toHaveBeenCalledWith('chromatic.config.json', 'utf8');
    });
  });

  it('errors when the specified file does not exist, even if a default exists', async () => {
    mockedExistsSync.mockImplementation((path: PathLike) => {
      if (path === 'chromatic.config.json') {
        return true;
      }

      return false;
    });
    mockedReadFile.mockImplementation(() => {
      throw new Error('ENOENT');
    });

    await expect(getConfiguration('missing.json')).rejects.toThrow(/could not be found/);

    expect(mockedReadFile).toHaveBeenCalledWith('missing.json', 'utf8');
    expect(mockedReadFile).not.toHaveBeenCalledWith('chromatic.config.json', 'utf8');
  });

  it('returns nothing if there is no config file and it was not specified', async () => {
    mockedExistsSync.mockReturnValue(false);

    expect(await getConfiguration()).toEqual({});
    expect(mockedReadFile).not.toHaveBeenCalled();
  });

  it('errors if config file contains invalid data', async () => {
    mockedReadFile.mockReturnValue(JSON.stringify({ projectToken: 1 }));

    await expect(getConfiguration('test.file')).rejects.toThrow(/projectToken/);
  });

  it('errors if config file contains unknown keys', async () => {
    mockedReadFile.mockReturnValue(JSON.stringify({ random: 1 }));

    await expect(getConfiguration('test.file')).rejects.toThrow(/random/);
  });

  it('suggests the nearest known key for each unknown key that has one', async () => {
    mockedReadFile.mockReturnValue(JSON.stringify({ onlyChange: true, untracedFiles: ['a'] }));
    const result = getConfiguration('test.file');

    await expect(result).rejects.toThrow(
      "Unrecognized key(s) in object: 'onlyChange', 'untracedFiles'"
    );
    await expect(result).rejects.toThrow('- onlyChange: Did you mean onlyChanged?');
    // untraced is 5 deletions away
    await expect(result).rejects.not.toThrow('untracedFiles:');
  });

  // Expected values follow commander's suggestSimilar: the closest keys at most 3 edits away
  // (adjacent transpositions count as one), with (length - distance) / length above 0.4.
  it.each([
    // 3 insertions: the distance limit is inclusive
    ['onlyChan', 'Did you mean onlyChanged?'],
    // one transposition; as 2 substitutions its similarity would be 1/3
    ['zpi', 'Did you mean zip?'],
    // 1 insertion to skip and 1 substitution to zip
    ['sip', 'Did you mean one of skip, zip?'],
  ])('suggests %s → %s', async (key, suggestion) => {
    mockedReadFile.mockReturnValue(JSON.stringify({ [key]: true }));

    await expect(getConfiguration('test.file')).rejects.toThrow(`- ${key}: ${suggestion}`);
  });

  it.each([
    // 2 substitutions from zip, but similarity 1/3
    'qiz',
    // 3 edits from zip, similarity exactly 0.4: the similarity limit is exclusive
    'zixxx',
    // 4 insertions from storybookBaseDir
    'storybookDir',
  ])('suggests nothing for %s', async (key) => {
    mockedReadFile.mockReturnValue(JSON.stringify({ [key]: true }));

    await expect(getConfiguration('test.file')).rejects.toThrow(/Unrecognized key/);
    await expect(getConfiguration('test.file')).rejects.not.toThrow(/Did you mean/);
  });

  it('errors if config file is unparseable', async () => {
    {
      mockedReadFile.mockReturnValue('invalid json');
      await expect(getConfiguration('test.file')).rejects.toThrow(
        /Configuration file .+ could not be parsed/
      );
    }
    {
      mockedReadFile.mockReturnValue('{ "foo": 1 "unexpectedString": 2 }');
      await expect(getConfiguration('test.file')).rejects.toThrow(
        /Configuration file .+ could not be parsed/
      );
    }
    {
      mockedReadFile.mockReturnValue('{ "unexpectedEnd": ');
      await expect(getConfiguration('test.file')).rejects.toThrow(
        /Configuration file .+ could not be parsed/
      );
    }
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
