import { z } from 'zod';

import { booleanIfText, booleanOrGlob, trueIfEmpty } from '../readers';
import { defineSection, notOn, optional, required } from '../rows';

export const TURBOSNAP = defineSection('TurboSnap:', {
  onlyChanged: {
    flag: '--only-changed [branch]',
    // An empty `--no-only-changed=` turns TurboSnap off, like the bare flag.
    fromFlag: (value: string | undefined, flags) =>
      flags.noOnlyChanged === '' ? false : booleanOrGlob(value),
    help: 'TurboSnap, on by default: Only run stories potentially affected by files changed since the baseline build. Only for [branch], if specified. Globs are supported via picomatch. For all other snapshots, TurboSnap will copy the baselines from the previous commit. Turn it off with --no-only-changed, or only for [branch] with --no-only-changed <branch>. Off by default with --vitest, --playwright, --cypress, --only-story-files or --only-story-names, and when CHROMATIC_TURBOSNAP_DISABLE_HASHES is true.',
    config: z.union([z.string(), z.boolean()]),
    fromConfig: booleanIfText,
    fromOverride: booleanIfText,
    action: {
      description:
        'TurboSnap, on by default: Only run stories potentially affected by files changed since the baseline build. Set to false to turn it off, or to a branch glob to run it only on matching branches. Off by default for Vitest, Playwright and Cypress, with onlyStoryFiles or onlyStoryNames, and when CHROMATIC_TURBOSNAP_DISABLE_HASHES is true',
    },
    value: optional<boolean | string>(),
    comment: 'Unset turns TurboSnap on by default; see resolveOnlyChanged.',
  },
  noOnlyChanged: {
    flag: notOn(
      '--no-only-changed <branch> sets it, through a hidden option that parseMainCommand reads'
    ),
    flagType: optional<string>(),
    fromFlag: (value: string | undefined) => value || undefined,
    config: notOn('the config file turns TurboSnap off on branches with onlyChanged'),
    action: notOn('the onlyChanged input turns TurboSnap off with false'),
    value: optional<string>(),
    comment: 'Branch glob where TurboSnap stays off even when onlyChanged turns it on.',
  },
  externals: {
    flag: '--externals <filepath>',
    help: 'Disable TurboSnap when any of these files have changed since the baseline build. Globs are supported via picomatch. This flag can be specified multiple times. Not with --no-only-changed unless it names a branch.',
    repeatable: true,
    config: z.array(z.string()),
    action: {
      description:
        'Disable TurboSnap when any of these files have changed since the baseline build',
      multiline: true,
    },
    value: required<string[] | undefined>(),
  },
  untraced: {
    flag: '--untraced <filepath>',
    help: 'Disregard these files and their dependencies when tracing dependent stories for TurboSnap. Globs are supported via picomatch. This flag can be specified multiple times. Not with --no-only-changed unless it names a branch.',
    repeatable: true,
    config: z.array(z.string()),
    action: {
      description:
        'Disregard these files and their dependencies when tracing dependent stories for TurboSnap',
      multiline: true,
    },
    value: required<string[] | undefined>(),
  },
  storybookBaseDir: {
    flag: '--storybook-base-dir <dirname>',
    help: 'Relative path from repository root to Storybook project root. Use with --storybook-build-dir when running Chromatic from a different directory than your Storybook.',
    config: z.string(),
    action: { description: 'Relative path from repository root to Storybook project root' },
    value: required<string | undefined>(),
  },
  storybookConfigDir: {
    flag: '--storybook-config-dir <dirname>',
    help: "Relative path from where you run Chromatic to your Storybook config directory ('.storybook'). Use with --storybook-build-dir when using a custom --config-dir (-c) flag for Storybook. [.storybook]",
    config: z.string(),
    action: {
      description: 'Relative path from where you run Chromatic to your Storybook config directory',
    },
    value: required<string | undefined>(),
  },
  traceChanged: {
    flag: '--trace-changed [mode]',
    fromFlag: trueIfEmpty,
    help: 'Print dependency trace for changed files to potentially affected story files. Set to "expanded" to list individual modules. Not with --no-only-changed unless it names a branch.',
    config: z.union([z.string(), z.boolean()]),
    action: {
      description:
        'Print dependency trace for changed files to potentially affected story files; set to "expanded" to list individual modules',
    },
    value: required<boolean | string>(),
  },
});
