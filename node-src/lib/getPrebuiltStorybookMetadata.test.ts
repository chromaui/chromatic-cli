import { describe, expect, it } from 'vitest';

import { getStorybookMetadataFromProjectJson } from './getPrebuiltStorybookMetadata';

describe('getStorybookMetadataFromProjectJson', () => {
  it.each([
    [
      'should return the metadata from the project.json file',
      'normalProjectJson',
      {
        version: '8.1.5',
        builder: { name: '@storybook/builder-webpack5', packageVersion: '8.1.5' },
      },
    ],
    [
      'should return the metadata from a Storybook 6 project.json file',
      'sb6ProjectJson',
      { version: '6.5.16', builder: { name: 'webpack4', packageVersion: '6.5.16' } },
    ],
    [
      'should return the metadata from the project.json file when the builder is missing',
      'sb6ProjectJsonMissingBuilder',
      { version: '6.5.16', builder: { name: 'webpack4', packageVersion: '6.5.16' } },
    ],
  ])('%s', async (_, fixture, expected) => {
    const projectJsonPath = `bin-src/__mocks__/${fixture}/project.json`;
    const metadata = await getStorybookMetadataFromProjectJson(projectJsonPath);

    expect(metadata).toEqual(expected);
  });

  it('should return the metadata from a project with @storybook framework name', async () => {
    const projectJsonPath = 'bin-src/__mocks__/atFrameworkNameProjectJson/project.json';
    const metadata = await getStorybookMetadataFromProjectJson(projectJsonPath);

    expect(metadata).toEqual({
      version: '10.0.0-beta.2',
      builder: {
        name: '@storybook/builder-vite',
        packageVersion: undefined,
      },
    });
  });
});
