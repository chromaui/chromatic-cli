import chalk from 'chalk';

import { warning } from '../../components/icons';

// Beyond this many, the rest are counted, so one warning stays a few lines on a large project.
const MAX_LISTED = 10;

/**
 * Warns that some Vitest stories reach no tracked file, so TurboSnap cannot see changes to them. The
 * title is a fixed phrase, so it can be searched for in uploaded logs; keep it unchanged.
 *
 * @param storyFiles The story files that reach no tracked file.
 *
 * @returns The message.
 */
export default (storyFiles: string[]) => {
  const listed = storyFiles.slice(0, MAX_LISTED).map((storyFile) => `  ${storyFile}`);
  const more = storyFiles.length - listed.length;
  return [
    chalk`${warning} {bold TurboSnap found Vitest stories without instrumentation}`,
    'TurboSnap cannot tell when a change affects these stories, so it may skip them when they change:',
    ...listed,
    ...(more > 0 ? [`  and ${more} more`] : []),
    chalk`Add {bold chromaticPlugin(\{ turboSnap: true \})} to each Vitest project that runs these tests, then run the tests again.`,
  ].join('\n');
};
