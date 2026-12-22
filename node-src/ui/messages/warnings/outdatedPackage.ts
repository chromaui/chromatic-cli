import chalk from 'chalk';
import semver from 'semver';
import { dedent } from 'ts-dedent';

import { InitialContext } from '../../..';
import { warning } from '../../components/icons';

// One command for every package manager, as Storybook's `npx storybook@latest upgrade` is: the
// latest doctor updates chromatic with the project's own package manager.
const upgradeCommand = 'npx chromatic@latest doctor --fix';

export default (ctx: InitialContext, latestVersion: string, inAction: boolean) =>
  inAction
    ? // The Action runs the CLI it bundles, so installing a package can't update it. Naming the
      // tag rather than a `uses:` line works for users who pin the Action to a commit SHA too.
      dedent(chalk`
        ${warning} {bold Using outdated GitHub Action}
        You are using an outdated version of the Chromatic GitHub Action (v${ctx.pkg.version}).
        A new major version is available (v${latestVersion}).
        Update {bold chromaui/action} to {bold v${semver.major(latestVersion)}} in your workflow to upgrade.
      `)
    : dedent(chalk`
        ${warning} {bold Using outdated package}
        You are using an outdated version of the Chromatic CLI (v${ctx.pkg.version}).
        A new major version is available (v${latestVersion}).
        Run {bold ${upgradeCommand}} to upgrade.
      `);
