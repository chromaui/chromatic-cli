import { z } from 'zod';

import { defineSection, required } from '../rows';

export const E2E = defineSection('Vitest, Playwright and Cypress:', {
  vitest: {
    flag: '--vitest',
    help: 'Upload Vitest test archives instead of a Storybook.',
    config: z.boolean(),
    value: required<boolean | undefined>(),
  },
  playwright: {
    flag: '--playwright',
    help: 'Upload Playwright test archives instead of a Storybook.',
    config: z.boolean(),
    value: required<boolean | undefined>(),
  },
  cypress: {
    flag: '--cypress',
    help: 'Upload Cypress test archives instead of a Storybook.',
    config: z.boolean(),
    value: required<boolean | undefined>(),
  },
});
