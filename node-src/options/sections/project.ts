import { z } from 'zod';

import { lastOf } from '../readers';
import { defineSection, notOn, optional, required } from '../rows';

export const PROJECT = defineSection('Project:', {
  projectToken: {
    flag: '-t, --project-token <token>',
    help: 'The unique code for your project. Alternatively, set CHROMATIC_PROJECT_TOKEN.',
    repeatable: true,
    // The Action passes one token as text.
    flagType: optional<string[] | string>(),
    fromFlag: lastOf,
    // Deprecated in the config file, in favor of projectId and the variable.
    config: z.string(),
    action: {
      description: 'Your chromatic project token (best provided via env.CHROMATIC_PROJECT_TOKEN)',
    },
    value: required<string>(),
  },
  configFile: {
    flag: '-c, --config-file <path>',
    help: 'Path to a configuration file containing the options listed in JSON format. Uses "chromatic.config.json" by default.',
    fromFlag: notOn('the run loads the file it names, which sets this to its path'),
    config: notOn('the path is chosen before the config file is read'),
    action: { description: 'Path from where to load the Chromatic config JSON file.' },
    value: optional<string | undefined>(),
  },
  projectId: {
    flag: notOn('the config file names the project; a flag passes a token instead'),
    config: z.string(),
    action: notOn('the config file names the project; the Action passes a token instead'),
    value: optional<string | undefined>(),
  },
  $schema: {
    flag: notOn("the config file's JSON schema, for editors"),
    config: z.string(),
    action: notOn("the config file's JSON schema, for editors"),
    value: optional<string | undefined>(),
  },
});
