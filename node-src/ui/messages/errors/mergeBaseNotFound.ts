import chalk from 'chalk';
import { dedent } from 'ts-dedent';

import { error, info } from '../../components/icons';
import link from '../../components/link';

const docsUrl =
  'https://www.chromatic.com/docs/branching-and-baselines#how-is-merge-base-calculated';

export default ({ patchHeadRef, patchBaseRef, missingRef }: any) =>
  missingRef
    ? dedent(chalk`
    ${error} {bold Failed to retrieve the merge base}
    Git can't find {bold ${missingRef}}. If it only exists on a remote, fetch it first, or name the remote branch, such as {bold origin/main}.
    ${info} Read more at ${link(docsUrl)}
  `)
    : dedent(chalk`
    ${error} {bold Failed to retrieve the merge base}
    Are you sure the head branch is a descendant (i.e. fork) of the base branch?
    Try running this command yourself: {bold git merge-base ${patchHeadRef} ${patchBaseRef}}
    ${info} Read more at ${link(docsUrl)}
  `);
