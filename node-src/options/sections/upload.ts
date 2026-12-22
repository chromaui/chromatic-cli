import { z } from 'zod';

import { defineSection, optional, required } from '../rows';

export const UPLOAD = defineSection('Upload:', {
  zip: {
    flag: '--zip',
    help: 'Publish your Storybook to Chromatic as a single zip file instead of individual content files.',
    config: z.boolean(),
    value: required<boolean | undefined>(),
  },
  fileHashing: {
    flag: '--no-file-hashing',
    help: 'Disable file hashing. This will cause all files to be uploaded on every build.',
    config: z.boolean(),
    value: required<boolean | undefined>(),
  },
  uploadMetadata: {
    flag: '--upload-metadata',
    help: "Upload Chromatic metadata files as part of the published Storybook. Includes diagnostics and log files, among others. This option enables --diagnostics-file, --log-file and --storybook-log-file, unless explicitly disabled via the 'no-' prefix. Defaults to enabled when running with TurboSnap.",
    config: z.boolean(),
    value: optional<boolean | undefined>(),
  },
  skipUpdateCheck: {
    flag: '--skip-update-check',
    help: 'Skip checking for available Chromatic package update.',
    config: z.boolean(),
    value: required<boolean | undefined>(),
  },
});
