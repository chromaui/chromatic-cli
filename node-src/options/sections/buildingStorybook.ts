import { z } from 'zod';

import { lastOf } from '../readers';
import { defineSection, notOn, optional, required } from '../rows';

const REACT_NATIVE = z
  .object({
    iosBuildCommand: z.string(),
    androidBuildCommand: z.string(),
    androidBuildArchitectures: z.array(z.string()),
    excludeStoryIds: z.array(z.string()),
  })
  .partial();

export const BUILDING_STORYBOOK = defineSection('Building Storybook:', {
  buildScriptName: {
    flag: '-b, --build-script-name <name>',
    help: 'The npm script Chromatic uses to build your Storybook before capturing snapshots. Use this if your Storybook build script is named differently. [build-storybook]',
    config: z.string(),
    action: { description: 'The npm script that builds your Storybook [build-storybook]' },
    value: required<string | undefined>(),
  },
  buildCommand: {
    flag: '--build-command <command>',
    help: 'The command Chromatic uses to build your Storybook before capturing snapshots. Use this if your Storybook build command does not exist in "scripts" of your package.json (like using NX). Requires --output-dir.',
    config: z.string(),
    action: {
      description:
        'The command that builds your Storybook (when your build command does not exist in "scripts" of your package.json)',
    },
    value: required<string | undefined>(),
  },
  outputDir: {
    flag: '-o, --output-dir <dirname>',
    help: 'Relative path to target directory for building your Storybook, in case you want to preserve it. Otherwise a temporary directory is used if possible.',
    repeatable: true,
    fromFlag: lastOf,
    config: z.string(),
    action: {
      description:
        'Relative path to target directory containing your Storybook (a temporary directory is used if this is not set)',
    },
    value: required<string>(),
  },
  storybookBuildDir: {
    flag: '-d, --storybook-build-dir <dirname>',
    help: 'If you have already built your Storybook, provide the path to the static build directory.',
    repeatable: true,
    fromFlag: lastOf,
    config: z.string(),
    action: {
      description:
        'Provide a directory with your built storybook; use if you have already built your storybook',
    },
    value: required<string>(),
  },
  reactNative: {
    flag: notOn('a React Native build reads these only from the config file'),
    config: REACT_NATIVE,
    action: notOn('a React Native build reads these only from the config file'),
    value: optional<z.infer<typeof REACT_NATIVE> | undefined>(),
  },
});
