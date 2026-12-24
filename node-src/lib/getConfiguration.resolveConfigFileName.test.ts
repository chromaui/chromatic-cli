import { PathLike } from 'fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mockedExistsSync, mockedReadFile } from './__fixtures__/mockedConfigFile';
import { getConfiguration } from './getConfiguration';

vi.mock('fs');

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
