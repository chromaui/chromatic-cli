import chalk from 'chalk';
import { dedent } from 'ts-dedent';

import { warning } from '../../components/icons';

export default () =>
  dedent(chalk`
    ${warning} {bold TurboSnap is on by default, but your Storybook has no stats file}
    This build captures every story, as before. To use TurboSnap, build your Storybook with {bold --stats-json} ({bold --webpack-stats-json} before Storybook 8.5).

    TurboSnap skips stories your code changes could not have affected. To turn it off and hide this warning, set {bold "onlyChanged": false} or pass {bold --no-only-changed}.
  `);
