import chalk from 'chalk';

import { HashBasedTurboSnap } from '../../../types';
import { info, warning } from '../../components/icons';
import link from '../../components/link';

const docsUrl = 'https://www.chromatic.com/docs/turbosnap';

/**
 * Explains why TurboSnap 2.0 bailed for the whole build, in words that finish "A full build is
 * required because ...".
 *
 * @param bailReason The Index's `turboSnapHashBailReason`.
 *
 * @returns The reason as a sentence fragment.
 */
export function hashBasedBailReason(bailReason: HashBasedTurboSnap['bailReason']) {
  switch (bailReason) {
    case 'NO_ANCESTORS':
      return 'this build has no ancestor builds';
    case 'NO_ANCESTOR_HASHES':
      return 'no ancestor build has file hashes to compare against';
    case 'NO_ANCESTOR_CONFIGURATION_MATCH':
      return 'the Storybook configuration differs from every ancestor build';
    default:
      return 'this build could not be compared against its ancestor builds';
  }
}

export default ({ hashBasedTurboSnap }: { hashBasedTurboSnap: HashBasedTurboSnap }) => {
  const { bailReason, outdatedViteBuilder } = hashBasedTurboSnap;
  return [
    chalk`${warning} {bold TurboSnap 2.0 disabled}`,
    `A full build is required because ${hashBasedBailReason(bailReason)}.`,
    ...(outdatedViteBuilder
      ? [
          chalk`This project's {bold @storybook/builder-vite} ${outdatedViteBuilder} leaves Vite's virtual modules out of preview-stats.json, so TurboSnap can't trace changes through them and treats the files behind them as affecting every story.`,
          chalk`Upgrade Storybook to {bold 10.6.8} or later, or to {bold 11.0.0} or later from an 11.0 prerelease, so TurboSnap can trace them.`,
        ]
      : []),
    `${info} Read more at ${link(docsUrl)}`,
  ].join('\n');
};
