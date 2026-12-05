import meow from 'meow';

import pkg from '../../package.json';
import { Flags } from '../types';
import { meowImportMeta } from './meowImportMeta';

/**
 * Parse arguments passed to the CLI.
 *
 * @param argv An array of arguments passed from the user.
 *
 * @returns An object containing the parsed arguments.
 */
export default function parseArguments(argv: string[]) {
  // Read `--no-only-changed <branch>` like `--no-only-changed=<branch>`; meow would otherwise turn
  // TurboSnap off everywhere and drop the branch.
  const args: string[] = [];
  for (const argument of argv) {
    const previous = args.at(-1);
    if (previous === '--no-only-changed' && !argument.startsWith('-')) {
      args[args.length - 1] = `${previous}=${argument}`;
    } else {
      args.push(argument);
    }
  }
  // meow keeps the bare flag and the branch form apart, so a mix of the two would pass unnoticed.
  // Arguments after `--` are positional, not flags.
  const end = args.includes('--') ? args.indexOf('--') : args.length;
  const offFlags = args
    .slice(0, end)
    .filter(
      (argument) => argument === '--no-only-changed' || argument.startsWith('--no-only-changed=')
    );
  if (offFlags.length > 1) {
    throw new Error('The flag --no-only-changed can only be set once.');
  }

  const { input, flags, help } = meow(
    `
    Chromatic CLI
      https://www.chromatic.com/docs/cli

    Usage
      $ chromatic --project-token <token>

    Required options
      --project-token, -t <token>               The unique code for your project. Alternatively, set CHROMATIC_PROJECT_TOKEN.

    Storybook options
      --build-script-name, -b [name]            The npm script Chromatic uses to build your Storybook before capturing snapshots. Use this if your Storybook build script is named differently. [build-storybook]
      --build-command <command>                 The command Chromatic uses to build your Storybook before capturing snapshots. Use this if your Storybook build command does not exist in "scripts" of your package.json (like using NX). Requires --output-dir.
      --output-dir, -o <dirname>                Relative path to target directory for building your Storybook, in case you want to preserve it. Otherwise a temporary directory is used if possible.
      --storybook-build-dir, -d <dirname>       If you have already built your Storybook, provide the path to the static build directory.

    Chromatic options
      --auto-accept-changes [branch]            If there are any changes to the build, automatically accept them. Only for [branch], if specified. Globs are supported via picomatch.
      --branch-name <branch>                    Override the branch name. Only meant to be used for unsupported CI integrations and fixing cross-fork PR comparisons. Also accepts <owner>:<branch> format.
      --ci                                      Mark this build as a CI build. Alternatively, set the 'CI' environment variable (present in most CI systems). This option implies --no-interactive.
      --config-file, -c <path>                  Path to a configuration file containing the options listed in JSON format. Uses "chromatic.config.json" by default.
      --exit-once-uploaded [branch]             Exit with 0 once the built version has been published to Chromatic. Only for [branch], if specified. Globs are supported via picomatch.
      --exit-zero-on-changes [branch]           If all tests render successfully but visual changes are found, exit with code 0 rather than the usual exit code 1. Only for [branch], if specified. Globs are supported via picomatch.
      --externals <filepath>                    Disable TurboSnap when any of these files have changed since the baseline build. Globs are supported via picomatch. This flag can be specified multiple times. Not with --no-only-changed unless it names a branch.
      --ignore-last-build-on-branch <branch>    Do not use the last build on this branch as a baseline if it is no longer in history (i.e. branch was rebased). Globs are supported via picomatch.
      --only-changed [branch]                   TurboSnap, on by default: Only run stories potentially affected by files changed since the baseline build. Only for [branch], if specified. Globs are supported via picomatch. For all other snapshots, TurboSnap will copy the baselines from the previous commit. Turn it off with --no-only-changed, or only for [branch] with --no-only-changed <branch>. Off by default with --vitest, --playwright, --cypress, --only-story-files, --only-story-names or --build-command, and when CHROMATIC_TURBOSNAP_DISABLE_HASHES is true.
      --only-story-files <filepath>             Only run a single story or a subset of stories by their filename(s). Specify the full path to the story file relative to the root of your Storybook project. Globs are supported via picomatch. This flag can be specified multiple times.
      --only-story-names <storypath>            Only run a single story or a subset of stories. Story paths typically look like "Path/To/Story". Globs are supported via picomatch. This flag can be specified multiple times.
      --patch-build <headbranch...basebranch>   Create a patch build to fix a missing PR comparison.
      --repository-slug <slug>                  Override the repository slug. Only meant to be used for unsupported CI integrations and fixing cross-fork PR comparisons. Format: <ownerName>/<repoName>.
      --skip [branch]                           Skip Chromatic tests, but mark the commit as passing. Avoids blocking PRs due to required merge checks. Only for [branch], if specified. Globs are supported via picomatch.
      --storybook-base-dir <dirname>            Relative path from repository root to Storybook project root. Use with --storybook-build-dir when running Chromatic from a different directory than your Storybook.
      --storybook-config-dir <dirname>          Relative path from where you run Chromatic to your Storybook config directory ('.storybook'). Use with --storybook-build-dir when using a custom --config-dir (-c) flag for Storybook. [.storybook]
      --untraced <filepath>                     Disregard these files and their dependencies when tracing dependent stories for TurboSnap. Globs are supported via picomatch. This flag can be specified multiple times. Not with --no-only-changed unless it names a branch.
      --zip                                     Publish your Storybook to Chromatic as a single zip file instead of individual content files.
      --skip-update-check                       Skip checking for available Chromatic package update.

    Debug options
      --debug                          Output verbose debugging information. This option implies --no-interactive, --diagnostics-file, --log-file.
      --diagnostics-file [filepath]    Write process context information to a JSON file. Disable via --no-diagnostics-file. [chromatic-diagnostics.json]
      --dry-run                        Run without actually publishing to Chromatic.
      --force-rebuild [branch]         Do not skip build when a rebuild is detected. Only for [branch], if specified. Globs are supported via picomatch.
      --junit-report [filepath]        Write build results to a JUnit XML file. {buildNumber} will be replaced with the actual build number. [chromatic-build-{buildNumber}.xml]
      --list                           List available stories. This requires running a full build.
      --log-file [filepath]            Write log output to a file. Disable via --no-log-file. [chromatic.log]
      --log-level <level>              One of "silent", "error", "warn", "info", "debug". Defaults to "info".
      --log-prefix <prefix>            Prefix for each log line. Defaults to current timestamp except in interactive mode. Set to "" to disable.
      --no-file-hashing                Disable file hashing. This will cause all files to be uploaded on every build.
      --no-interactive                 Don't ask interactive questions about your setup and don't overwrite output. Always true in non-TTY environments.
      --storybook-log-file [filepath]  Write Storybook build output to a file. Disable via --no-storybook-log-file. [storybook-build.log]
      --trace-changed [mode]           Print dependency trace for changed files to potentially affected story files. Set to "expanded" to list individual modules. Not with --no-only-changed unless it names a branch.
      --upload-metadata                Upload Chromatic metadata files as part of the published Storybook. Includes diagnostics and log files, among others. This option enables --diagnostics-file, --log-file and --storybook-log-file, unless explicitly disabled via the 'no-' prefix. Defaults to enabled when running with TurboSnap.

    Deprecated options
      --preserve-missing            Treat missing stories as unchanged rather than deleted when comparing to the baseline.
    `,
    {
      importMeta: meowImportMeta,
      argv: args,
      booleanDefault: undefined,
      description: false,

      // Prevent meow from parsing the project's package.json file because if the `version` field
      // isn't a proper semver string, the process silently exits.
      pkg: {},

      version: pkg.version,
      flags: {
        // Required options
        projectToken: { type: 'string', shortFlag: 't', isMultiple: true },

        // Storybook options
        buildScriptName: { type: 'string', shortFlag: 'b' },
        buildCommand: { type: 'string' },
        outputDir: { type: 'string', shortFlag: 'o', isMultiple: true },
        storybookBuildDir: { type: 'string', shortFlag: 'd', isMultiple: true },

        // Chromatic options
        autoAcceptChanges: { type: 'string' },
        branchName: { type: 'string' },
        ci: { type: 'boolean' },
        configFile: { type: 'string', shortFlag: 'c' },
        exitOnceUploaded: { type: 'string' },
        exitZeroOnChanges: { type: 'string' },
        externals: { type: 'string', isMultiple: true },
        ignoreLastBuildOnBranch: { type: 'string' },
        onlyChanged: { type: 'string' },
        noOnlyChanged: { type: 'string' },
        onlyStoryFiles: { type: 'string', isMultiple: true },
        onlyStoryNames: { type: 'string', isMultiple: true },
        patchBuild: { type: 'string' },
        repositorySlug: { type: 'string' },
        skip: { type: 'string' },
        storybookBaseDir: { type: 'string' },
        storybookConfigDir: { type: 'string' },
        untraced: { type: 'string', isMultiple: true },
        zip: { type: 'boolean' },

        // Debug options
        debug: { type: 'boolean' },
        diagnosticsFile: { type: 'string' },
        dryRun: { type: 'boolean' },
        fileHashing: { type: 'boolean', default: true },
        forceRebuild: { type: 'string' },
        interactive: { type: 'boolean', default: true },
        junitReport: { type: 'string' },
        list: { type: 'boolean' },
        logFile: { type: 'string' },
        logLevel: { type: 'string', choices: ['silent', 'error', 'warn', 'info', 'debug'] },
        logPrefix: { type: 'string' },
        storybookLogFile: { type: 'string' },
        traceChanged: { type: 'string' },
        uploadMetadata: { type: 'boolean' },

        // Deprecated options
        preserveMissing: { type: 'boolean' },
      },
    }
  );

  return { argv, input, flags: flags as Flags, help, pkg };
}
