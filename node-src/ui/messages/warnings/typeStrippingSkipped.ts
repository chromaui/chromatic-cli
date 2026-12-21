import chalk from 'chalk';
import { dedent } from 'ts-dedent';

import type { TypeStrippingSkipReason } from '../../../lib/turbosnap/v2/typeStripping';
import { warning } from '../../components/icons';

const reasons: Record<TypeStrippingSkipReason, string> = {
  vue: 'Vue compiles component props from TypeScript types',
  decorators: 'decorator metadata can record TypeScript types',
  argTypesRegex: 'argTypesRegex adds actions for props read from TypeScript types',
  'esbuild-not-found': 'no esbuild could be loaded from your project or its Storybook install',
};

export default (reason: TypeStrippingSkipReason, file?: string) =>
  dedent(chalk`
    ${warning} {bold TurboSnap 2.0 hashed TypeScript files with their types}
    {bold CHROMATIC_TURBOSNAP_STRIP_TYPES} is set, but ${reasons[reason]}${file ? chalk` ({bold ${file}})` : ''}.
    TurboSnap 2.0 hashed every file as it is, so an edit to types alone can still recapture stories. Nothing else about this build changes.
  `);
