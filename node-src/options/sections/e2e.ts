import { z } from 'zod';

import { trueIfEmpty } from '../readers';
import { defineSection, required } from '../rows';

export const E2E = defineSection('Vitest, Playwright and Cypress:', {
  vitest: {
    flag: '--vitest',
    help: 'Upload Vitest test archives instead of a Storybook.',
    fromFlag: trueIfEmpty,
    config: z.boolean(),
    action: { description: 'Run build against `@chromatic-com/vitest` test archives' },
    value: required<boolean | undefined>(),
  },
  playwright: {
    flag: '--playwright',
    help: 'Upload Playwright test archives instead of a Storybook.',
    fromFlag: trueIfEmpty,
    config: z.boolean(),
    action: { description: 'Run build against `@chromatic-com/playwright` test archives' },
    value: required<boolean | undefined>(),
  },
  cypress: {
    flag: '--cypress',
    help: 'Upload Cypress test archives instead of a Storybook.',
    fromFlag: trueIfEmpty,
    config: z.boolean(),
    action: { description: 'Run build against `@chromatic-com/cypress` test archives' },
    value: required<boolean | undefined>(),
  },
});
