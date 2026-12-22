import { defineSection, optional, required } from '../rows';

export const DERIVED = defineSection('Derived', {
  fromCI: {
    value: required<boolean>(),
    derived: '--ci, else the CI variable',
  },
  originalArgv: {
    value: required<string[]>(),
    derived: 'the arguments the run started with',
  },
  persistLogFile: {
    value: optional<boolean>(),
    derived: 'logFile and debug',
    comment:
      'Whether the log file should be kept after the run (true when a path was explicitly configured or --debug is set).',
  },
  persistDiagnosticsFile: {
    value: optional<boolean>(),
    derived: 'diagnosticsFile and debug',
    comment:
      'Whether the diagnostics file should be kept after the run (true when a path was explicitly configured or --debug is set).',
  },
  ownerName: {
    value: required<string>(),
    derived: "the owner in --branch-name's <owner>:<branch>, else --repository-slug's",
  },
  patchHeadRef: {
    value: required<string>(),
    derived: "--patch-build's head branch",
  },
  patchBaseRef: {
    value: required<string>(),
    derived: "--patch-build's base branch",
  },
});
