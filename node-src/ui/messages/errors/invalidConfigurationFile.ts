import chalk from 'chalk';
import { dedent } from 'ts-dedent';
import type { ZodError } from 'zod';

import { error } from '../../components/icons';

export const invalidConfigurationFile = (
  configFile: string,
  err: ZodError,
  suggestions: Record<string, string[]> = {}
) => {
  const { formErrors, fieldErrors } = err.flatten();
  const formLines = [
    ...formErrors.map((message) => chalk`- {bold ${message}}`),
    ...Object.entries(suggestions).map(([key, similar]) =>
      similar.length > 1
        ? chalk`- {bold ${key}}: Did you mean one of ${similar.join(', ')}?`
        : chalk`- {bold ${key}}: Did you mean ${similar[0]}?`
    ),
  ];

  return dedent(chalk`
    ${error} Configuration file {bold ${configFile}} was invalid, please check the allowed keys.
    ${formLines.length > 0 ? `\n${formLines.join('\n    ')}\n\n` : ''}
    ${Object.entries(fieldErrors)
      .map(([field, message]) => chalk`- {bold ${field}}: ${message}`)
      .join('\n    ')}
  `);
};
