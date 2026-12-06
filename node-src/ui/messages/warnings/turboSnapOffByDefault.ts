import chalk from 'chalk';
import { dedent } from 'ts-dedent';

import { warning } from '../../components/icons';

export default ({ reason, testType }: { reason: string; testType: string }) =>
  dedent(chalk`
    ${warning} {bold TurboSnap is off for this build, so every ${testType} is captured}
    TurboSnap is on by default, but it couldn't run here:
    ${reason}
    Fix that to capture only what your changes affect, or set {bold "onlyChanged": false} (or pass {bold --no-only-changed}) to turn TurboSnap off and hide this warning.
  `);
