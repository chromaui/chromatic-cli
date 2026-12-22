import chalk from 'chalk';
import { dedent } from 'ts-dedent';

import { error, info } from '../../components/icons';
import link from '../../components/link';

const docsUrl =
  'https://www.chromatic.com/docs/branching-and-baselines#how-is-merge-base-calculated';

export default ({ patchHeadRef, patchBaseRef, missingRef, shallow }: any) => {
  if (missingRef) {
    return dedent(chalk`
    ${error} {bold Failed to retrieve the merge base}
    Git can't find {bold ${missingRef}}. If it only exists on a remote, fetch it first, or name the remote branch, such as {bold origin/main}.
    ${info} Read more at ${link(docsUrl)}
  `);
  }
  if (shallow) {
    return dedent(chalk`
    ${error} {bold Failed to retrieve the merge base}
    This is a shallow clone, which holds only part of the git history, so it may be missing the commits that {bold ${patchHeadRef}} and {bold ${patchBaseRef}} share.
    Fetch the full history, then run Chromatic again. On GitHub Actions, set {bold fetch-depth: 0} on {bold actions/checkout}. On GitLab CI, set {bold GIT_DEPTH: 0}. Elsewhere, run {bold git fetch --unshallow} first.
    ${info} Read more at ${link(docsUrl)}
  `);
  }
  return dedent(chalk`
    ${error} {bold Failed to retrieve the merge base}
    Are you sure the head branch is a descendant (i.e. fork) of the base branch?
    Try running this command yourself: {bold git merge-base ${patchHeadRef} ${patchBaseRef}}
    ${info} Read more at ${link(docsUrl)}
  `);
};
