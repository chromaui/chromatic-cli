import buildTimedOut from './buildTimedOut';

export default {
  title: 'CLI/Messages/Errors',
};

export const BuildTimedOut = () =>
  buildTimedOut({
    buildCommand: 'npm run build-storybook',
    buildLogFile: '/path/to/project/build-storybook.log',
    timeout: 600_000,
    buildLog: `info @storybook/react v8.6.0\ninfo => Building preview..\ninfo => Compiling preview..`,
  });
