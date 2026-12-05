import chalk from 'chalk';
import { dedent } from 'ts-dedent';

import { warning } from '../../components/icons';

export default () =>
  dedent(chalk`
    ${warning} {bold TurboSnap is on by default, but your Storybook has no stats file}
    This build captures every story, as before. Build your Storybook with {bold --stats-json} ({bold --webpack-stats-json} before Storybook 8) so TurboSnap captures only the stories your changes affect.
    To hide this warning, set {bold "onlyChanged": false} or pass {bold --no-only-changed}.
  `);
