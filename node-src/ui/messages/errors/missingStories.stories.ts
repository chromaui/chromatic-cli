import missingStories from './missingStories';

export default {
  title: 'CLI/Messages/Errors',
};

export const MissingStories = () =>
  missingStories({
    options: { buildScriptName: 'build:storybook' },
    buildLogFile: '/path/to/project/build-storybook.log',
    runtimeMetadata: { nodePlatform: 'darwin', nodeVersion: '18.12.1', packageManager: 'pnpm' },
  } as any);

export const MissingStoriesWithoutPackageManager = () =>
  missingStories({
    options: { buildScriptName: 'build:storybook' },
    buildLogFile: '/path/to/project/build-storybook.log',
  } as any);
