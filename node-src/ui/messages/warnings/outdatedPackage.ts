import chalk from 'chalk';
import { dedent } from 'ts-dedent';

import { InitialContext } from '../../..';
import { warning } from '../../components/icons';

// One command for every package manager, as Storybook's `npx storybook@latest upgrade` is: the
// latest doctor updates chromatic with the project's own package manager.
const upgradeCommand = 'npx chromatic@latest doctor --fix';

export default (ctx: InitialContext, latestVersion: string) =>
  dedent(chalk`
    ${warning} {bold Using outdated package}
    You are using an outdated version of the Chromatic CLI (v${ctx.pkg.version}).
    A new major version is available (v${latestVersion}).
    Run {bold ${upgradeCommand}} to upgrade.
  `);
