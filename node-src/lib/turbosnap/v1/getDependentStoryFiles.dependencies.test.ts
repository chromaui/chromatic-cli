import { describe, expect, it } from 'vitest';

import { CSF_GLOB, getContext, statsPath } from './__fixtures__/storyFilesContext';
import { getDependentStoryFiles } from './getDependentStoryFiles';

describe('getDependentStoryFiles', () => {
  it('does not bail on changed global file', async () => {
    const changedFiles = [
      'src/foo.stories.js',
      'package.json',
      'package-lock.json',
      'yarn.lock',
      'pnpm-lock.yaml',
    ];
    const modules = [
      {
        id: './src/foo.stories.js',
        name: './src/foo.stories.js',
        reasons: [{ moduleName: CSF_GLOB }],
      },
      {
        id: CSF_GLOB,
        name: CSF_GLOB,
        reasons: [{ moduleName: './.storybook/generated-stories-entry.js' }],
      },
    ];
    const ctx = getContext();
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: {
        './src/foo.stories.js': ['src/foo.stories.js'],
      },
    });
    expect(result.turboSnap.bailReason).toBeUndefined();
  });

  it('only runs tests for stories affected by dependency changes', async () => {
    const changedFiles = [];
    const changedDependencies = ['@adobe/css-tools'];
    const modules = [
      {
        id: './node_modules/@adobe/css-tools/dist/index.js',
        name: './node_modules/@adobe/css-tools/dist/index.js',
        reasons: [{ moduleName: './src/foo.stories.js' }],
      },
      {
        id: './src/foo.stories.js',
        name: './src/foo.stories.js',
        reasons: [{ moduleName: CSF_GLOB }],
      },
      {
        id: CSF_GLOB,
        name: CSF_GLOB,
        reasons: [{ moduleName: './.storybook/generated-stories-entry.js' }],
      },
    ];
    const ctx = getContext();
    const result = await getDependentStoryFiles(
      ctx,
      { modules },
      statsPath,
      changedFiles,
      changedDependencies
    );
    expect(result.turboSnap.bailReason).toBeUndefined();
    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: {
        './src/foo.stories.js': ['src/foo.stories.js'],
      },
    });
  });

  it('does not bail on dependency changes to package manifest file when untraced', async () => {
    const changedFiles = ['src/foo.stories.js', 'src/package.json', 'src/package-lock.json'];
    const modules = [
      {
        id: './src/foo.stories.js',
        name: './src/foo.stories.js',
        reasons: [{ moduleName: CSF_GLOB }],
      },
      {
        id: CSF_GLOB,
        name: CSF_GLOB,
        reasons: [{ moduleName: './.storybook/generated-stories-entry.js' }],
      },
    ];
    const rawContext = getContext({
      untraced: ['**/(package.json|package-lock.json|yarn.lock|pnpm-lock.yaml)'],
    });
    const ctx = {
      ...rawContext,
      // signifying the package.json file had dependency changes
      git: { ...rawContext.git, changedPackageManifests: ['src/package.json'] },
    };
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result.turboSnap.bailReason).toBeUndefined();
    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: {
        './src/foo.stories.js': ['src/foo.stories.js'],
      },
    });
  });

  it('bails with bailSubreason "nodeModulesMissingInStats" when the stats file has no node_modules entries', async () => {
    const changedFiles = ['package.json'];
    const changedDependencies = ['some-pkg'];
    const modules = [
      {
        id: './src/foo.stories.js',
        name: './src/foo.stories.js',
        reasons: [{ moduleName: CSF_GLOB }],
      },
      {
        id: CSF_GLOB,
        name: CSF_GLOB,
        reasons: [{ moduleName: './.storybook/generated-stories-entry.js' }],
      },
    ];
    const rawContext = getContext();
    const ctx = {
      ...rawContext,
      git: { ...rawContext.git, changedFiles: ['package.json'] },
    };
    const result = await getDependentStoryFiles(
      ctx,
      { modules },
      statsPath,
      changedFiles,
      changedDependencies
    );
    expect(result.status).toBe('bailed');
    expect(result.turboSnap.bailReason).toEqual({
      changedPackageFiles: ['package.json'],
      bailSubreason: 'nodeModulesMissingInStats',
    });
  });

  it('does not set bailSubreason when there are no changed dependencies', async () => {
    const changedFiles = ['package.json'];
    const changedDependencies: string[] = [];
    const modules = [
      {
        id: './src/foo.stories.js',
        name: './src/foo.stories.js',
        reasons: [{ moduleName: CSF_GLOB }],
      },
      {
        id: CSF_GLOB,
        name: CSF_GLOB,
        reasons: [{ moduleName: './.storybook/generated-stories-entry.js' }],
      },
    ];
    const rawContext = getContext();
    const ctx = {
      ...rawContext,
      git: { ...rawContext.git, changedFiles: ['package.json'] },
    };
    const result = await getDependentStoryFiles(
      ctx,
      { modules },
      statsPath,
      changedFiles,
      changedDependencies
    );
    expect(result.turboSnap.bailReason).toBeUndefined();
  });
});
