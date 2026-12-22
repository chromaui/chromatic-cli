import { z } from 'zod';

import { defineSection, notOn, required } from '../rows';

export const SELECTING_STORIES = defineSection('Selecting stories:', {
  onlyStoryFiles: {
    flag: '--only-story-files <filepath>',
    help: 'Only run a single story or a subset of stories by their filename(s). Specify the full path to the story file relative to the root of your Storybook project. Globs are supported via picomatch. This flag can be specified multiple times.',
    repeatable: true,
    config: z.array(z.string()),
    action: {
      description: 'Only run a single story or a subset of stories by their filename(s)',
      multiline: true,
    },
    value: required<string[] | undefined>(),
  },
  onlyStoryNames: {
    flag: '--only-story-names <storypath>',
    help: 'Only run a single story or a subset of stories. Story paths typically look like "Path/To/Story". Globs are supported via picomatch. This flag can be specified multiple times.',
    repeatable: true,
    config: z.array(z.string()),
    action: {
      description: 'Only run a single story or a subset of stories by their name',
      multiline: true,
    },
    value: required<string[] | undefined>(),
  },
  list: {
    flag: '--list',
    help: 'List available stories. This requires running a full build.',
    config: notOn('listing stories is per run'),
    action: notOn('not an Action input today'),
    value: required<boolean | undefined>(),
  },
});
