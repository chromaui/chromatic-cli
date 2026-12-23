import { z } from 'zod';

import {
  DEFAULT_DIAGNOSTICS_FILE,
  DEFAULT_LOG_FILE,
  DEFAULT_REPORT_FILE,
  fileIfEmpty,
  fileUnlessOff,
} from '../readers';
import { defineSection, notOn, optional, required } from '../rows';

const LOG_LEVELS = ['silent', 'error', 'warn', 'info', 'debug'] as const;

export const OUTPUT = defineSection('Output and debugging:', {
  dryRun: {
    flag: '--dry-run',
    help: 'Run without actually publishing to Chromatic.',
    config: notOn('a dry run is per run'),
    action: { description: 'Run without actually publishing to Chromatic' },
    value: required<boolean | undefined>(),
  },
  debug: {
    flag: '--debug',
    help: 'Output verbose debugging information. This option implies --no-interactive, --diagnostics-file, --log-file.',
    config: z.boolean(),
    action: { description: 'Output verbose debugging information' },
    value: required<boolean>(),
  },
  logLevel: {
    flag: '--log-level <level>',
    help: 'Defaults to "info".',
    choices: LOG_LEVELS,
    fromFlag: notOn('the logger reads it when the run starts; only run({ options }) sets this'),
    config: notOn('the flag or LOG_LEVEL sets the logger, before the config file is read'),
    action: { description: 'One of: silent, error, warn, info, debug (default: info)' },
    value: optional<(typeof LOG_LEVELS)[number] | undefined>(),
  },
  logFile: {
    flag: '--log-file [filepath]',
    help: 'Write log output to a file. Disable via --no-log-file. [chromatic.log]',
    fromFlag: fileUnlessOff(DEFAULT_LOG_FILE),
    config: z.union([z.string(), z.boolean()]),
    fromConfig: fileUnlessOff(DEFAULT_LOG_FILE),
    action: { description: 'Write CLI logs to a file' },
    value: optional<string | undefined>(),
  },
  logPrefix: {
    flag: '--log-prefix <prefix>',
    help: 'Prefix for each log line. Defaults to current timestamp except in interactive mode. Set to "" to disable.',
    fromFlag: notOn('the logger reads it when the run starts; only run({ options }) sets this'),
    config: notOn('the flag or LOG_PREFIX sets the logger, before the config file is read'),
    action: { description: 'Custom prefix for log messages (default: current timestamp)' },
    value: optional<string | undefined>(),
  },
  diagnosticsFile: {
    flag: '--diagnostics-file [filepath]',
    help: 'Write process context information to a JSON file. Disable via --no-diagnostics-file. [chromatic-diagnostics.json]',
    fromFlag: fileUnlessOff(DEFAULT_DIAGNOSTICS_FILE),
    config: z.union([z.string(), z.boolean()]),
    fromConfig: fileUnlessOff(DEFAULT_DIAGNOSTICS_FILE),
    action: { description: 'Write process context information to a JSON file' },
    value: optional<string | undefined>(),
  },
  storybookLogFile: {
    flag: '--storybook-log-file [filepath]',
    help: 'Write Storybook build output to a file. Disable via --no-storybook-log-file. [build-storybook.log, or build-archive.log for E2E builds]',
    // The Action's JSON-parsed input can be null, which leaves the config file's path or the
    // default, as an unset flag does.
    fromFlag: (value?: unknown) => value ?? undefined,
    config: z.union([z.string(), z.boolean()]),
    action: { description: 'Write Storybook build logs to a file' },
    value: required<string | undefined>(),
  },
  junitReport: {
    flag: '--junit-report [filepath]',
    help: 'Write build results to a JUnit XML file. {buildNumber} will be replaced with the actual build number. [chromatic-build-{buildNumber}.xml]',
    fromFlag: fileIfEmpty(DEFAULT_REPORT_FILE),
    config: z.union([z.string(), z.boolean()]),
    fromConfig: fileUnlessOff(DEFAULT_REPORT_FILE),
    action: { description: 'Write build results to a JUnit XML file' },
    value: optional<string | undefined>(),
  },
  interactive: {
    flag: '--no-interactive',
    fromFlag: notOn(
      'resolveOptions works it out from the flag, --ci, --debug, CI and the terminal'
    ),
    help: "Don't ask interactive questions about your setup and don't overwrite output. Always true in non-TTY environments.",
    config: notOn('whether to ask depends on the terminal the run has'),
    action: notOn('the Action never asks questions; it passes interactive: false'),
    value: required<boolean>(),
  },
});
