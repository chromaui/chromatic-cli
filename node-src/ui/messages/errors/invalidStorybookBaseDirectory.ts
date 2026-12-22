import chalk from 'chalk';
import { dedent } from 'ts-dedent';

import { error } from '../../components/icons';

export const invalidStorybookBaseDirectory = () =>
  dedent(chalk`
    ${error} TurboSnap disabled until base directory is set correctly
    The base directory allows TurboSnap to trace files.
    Set the {bold --storybook-base-dir} option as the relative path from the repository root to the Storybook project root.
    For Storybook and Vitest, the relative source file paths in {bold preview-stats.json} resolve from that directory.
    Run {bold npx chromatic doctor} to check your setup.
  `);
