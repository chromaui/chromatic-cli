import { describe, expect, it, vi } from 'vitest';

import TestLogger from '../../testLogger';
import { traceChangedFiles } from '.';
import { findChangedDependencies as findChangedDependenciesDep } from './findChangedDependencies';
import { getDependentStoryFiles as getDependentStoryFilesDep } from './getDependentStoryFiles';

vi.mock('../../checkStorybookBaseDirectory');
vi.mock('./findChangedDependencies');
vi.mock('./getDependentStoryFiles');

const findChangedDependencies = vi.mocked(findChangedDependenciesDep);
const getDependentStoryFiles = vi.mocked(getDependentStoryFilesDep);

const log = new TestLogger();
const statsPath = '/static/preview-stats.json';
const stats = { modules: [] };
// No git root, so the preview config check returns before it reads the Storybook.
const getContext = (options = {}) =>
  ({
    log,
    options,
    git: {
      changedFiles: ['package.json'],
      packageMetadataChanges: [{ changedFiles: ['package.json'], commit: 'abcdef' }],
    },
    turboSnap: {},
  }) as any;

describe('traceChangedFiles with changed dependencies', () => {
  it.each([
    [['moment', 'react'], {}, 'Found 2 changed dependencies:\n  moment\n  react'],
    [[], {}, 'Found 0 changed dependencies'],
    [['moment'], { interactive: true }, undefined],
  ])('lists the changed dependencies %j with options %j', async (names, options, message) => {
    findChangedDependencies.mockResolvedValue(names);
    getDependentStoryFiles.mockResolvedValue({
      status: 'traced',
      onlyStoryFiles: {},
      turboSnap: {},
      untracedFiles: [],
    });

    const result = await traceChangedFiles(getContext(options), stats, statsPath);

    expect(log.info.mock.calls).toEqual(message ? [[message]] : []);
    expect(getDependentStoryFiles).toHaveBeenCalledWith(
      expect.anything(),
      stats,
      statsPath,
      ['package.json'],
      names
    );
    expect(result).toMatchObject({ status: 'traced', changedDependencyNames: names });
  });

  it('returns a bail from tracing without the changed dependencies', async () => {
    findChangedDependencies.mockResolvedValue(['moment']);
    getDependentStoryFiles.mockResolvedValue({
      status: 'bailed',
      turboSnap: { bailReason: { changedStorybookFiles: ['.storybook/preview.js'] } },
    });

    const result = await traceChangedFiles(getContext(), stats, statsPath);

    expect(result).toStrictEqual({
      status: 'bailed',
      turboSnap: {
        bailReason: { changedStorybookFiles: ['.storybook/preview.js'] },
        previewConfigInStats: undefined,
      },
    });
  });
});
