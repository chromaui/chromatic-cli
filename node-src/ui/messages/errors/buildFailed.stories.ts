import { buildFailed, reactNativeBuildFailed } from './buildFailed';

export default {
  title: 'CLI/Messages/Errors',
};

const buildCommand =
  'npm run build-storybook -- --output-dir /var/folders/h3/ff9kk23958l99z2qbzfjdlxc0000gn/T/chromatic-10717MxArPfgMkIgp';

const runtimeMetadata = {
  nodePlatform: 'darwin',
  nodeVersion: '18.12.1',
  packageManager: 'npm',
  packageManagerVersion: '8.19.2',
};

const buildLog = `
info @storybook/react v6.1.0-alpha.33
info
info => Cleaning outputDir /var/folders/h3/ff9kk23958l99z2qbzfjdlxc0000gn/T/chromatic-10717MxArPfgMkIgp
info => Using prebuilt manager
info => Building preview..
info => Loading preview config..
info => Loading presets
info => Loading 1 config file in "./.storybook"
info => Loading 7 other files in "./.storybook"
info => Adding stories defined in ".storybook/main.js"
info => Using default Webpack setup
info => Compiling preview..
<s> [webpack.Progress] 0% compiling
<s> [webpack.Progress] 100%

info => Preview built (15 s)
WARN asset size limit: The following asset(s) exceed the recommended size limit (244 KiB).
WARN This can impact web performance.
WARN Assets:
WARN   vendors~main.8387e2f6505d1198087b.bundle.js (3.88 MiB)
WARN entrypoint size limit: The following entrypoint(s) combined asset size exceeds the recommended limit (244 KiB). This can impact web performance.
WARN Entrypoints:
WARN   main (3.9 MiB)
WARN       runtime~main.8387e2f6505d1198087b.bundle.js
WARN       vendors~main.8387e2f6505d1198087b.bundle.js
WARN       main.8387e2f6505d1198087b.bundle.js
WARN
WARN webpack performance recommendations:
WARN You can limit the size of your bundles by using import() or require.ensure to lazy load some parts of your application.
WARN For more info visit https://webpack.js.org/guides/code-splitting/
info => Output directory: /var/folders/h3/ff9kk23958l99z2qbzfjdlxc0000gn/T/chromatic-10717MxArPfgMkIgp
`;

const reactNativeBuildLog = `
FAILURE: Build failed with an exception.

* What went wrong:
Execution failed for task ':app:createBundleReleaseJsAndAssets'.
> Process 'command 'node'' finished with non-zero exit value 7

* Try:
> Run with --stacktrace option to get the stack trace.
> Run with --info or --debug option to get more log output.
> Run with --scan to get full insights.
> Get more help at https://help.gradle.org.

Deprecated Gradle features were used in this build, making it incompatible with Gradle 9.0.

You can use '--warning-mode all' to show the individual deprecation warnings and determine if they come from your own scripts or plugins.

For more on this, please refer to https://docs.gradle.org/8.14.3/userguide/command_line_interface.html#sec:command_line_warnings in the Gradle documentation.

BUILD FAILED in 17s
578 actionable tasks: 47 executed, 531 up-to-date
`;

export const BuildFailed = () =>
  buildFailed(
    {
      options: { buildScriptName: 'build:storybook' },
      buildCommand,
      buildLogFile: '/path/to/project/build-storybook.log',
      runtimeMetadata,
    } as any,
    { message: 'Command failed with exit code 1' },
    buildLog
  );

export const BuildFailedWithoutPackageManager = () =>
  buildFailed(
    {
      options: { buildScriptName: 'build:storybook' },
      buildCommand,
      buildLogFile: '/path/to/project/build-storybook.log',
      runtimeMetadata: { nodePlatform: 'darwin', nodeVersion: '18.12.1' },
    } as any,
    { message: 'Command failed with exit code 1' },
    buildLog
  );

export const BuildFailedWithCommand = () =>
  buildFailed(
    {
      options: { buildCommand: 'nx run my-app:build-storybook' },
      buildCommand,
      buildLogFile: '/path/to/project/build-storybook.log',
      runtimeMetadata,
    } as any,
    { message: 'Command failed with exit code 1' },
    buildLog
  );

export const ReactNativeBuildFailed = () =>
  reactNativeBuildFailed(
    {
      reactNativeBuildLogFile:
        '/path/to/project/storybook-static/.chromatic/react-native-build.log',
      runtimeMetadata,
    } as any,
    { message: 'Command failed with exit code 1' },
    reactNativeBuildLog
  );
