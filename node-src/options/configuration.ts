import { z, type ZodTypeAny } from 'zod';

import { hasConfig, type Row } from './rows';
import { SECTIONS } from './sections';
import type { Configuration } from './types.generated';

/**
 * The config file's keys as the schema listed them before the option rows. zod reports invalid
 * values and returns a file's keys in schema order, so this keeps both as they were. Keys added
 * since follow in row order; don't add them here.
 */
const KEY_ORDER_BEFORE_ROWS = [
  '$schema',
  'projectId',
  'projectToken',
  'onlyChanged',
  'onlyStoryFiles',
  'onlyStoryNames',
  'traceChanged',
  'untraced',
  'externals',
  'debug',
  'diagnosticsFile',
  'fileHashing',
  'junitReport',
  'zip',
  'autoAcceptChanges',
  'exitZeroOnChanges',
  'exitOnceUploaded',
  'ignoreLastBuildOnBranch',
  'gitTimeout',
  'buildScriptName',
  'buildCommand',
  'playwright',
  'cypress',
  'vitest',
  'outputDir',
  'skip',
  'skipUpdateCheck',
  'storybookBuildDir',
  'storybookBaseDir',
  'storybookConfigDir',
  'storybookLogFile',
  'logFile',
  'uploadMetadata',
  'reactNative',
] as const satisfies readonly (keyof Configuration)[];

const position = (key: string) => {
  const index = (KEY_ORDER_BEFORE_ROWS as readonly string[]).indexOf(key);
  return index === -1 ? KEY_ORDER_BEFORE_ROWS.length : index;
};

const configRows = SECTIONS.flatMap(({ rows }) =>
  Object.entries<Row>(rows).filter((entry): entry is [string, Row & { config: ZodTypeAny }] =>
    hasConfig(entry[1])
  )
).sort(([a], [b]) => position(a) - position(b));

/** The config file's schema: every key a row declares, none required, and no others. */
export const configurationSchema = z
  .object(Object.fromEntries(configRows.map(([key, row]) => [key, row.config])))
  .partial()
  .strict();

/**
 * The config file's values in the units `Options` uses, such as `gitTimeout` in milliseconds where
 * the file has seconds.
 *
 * @param configuration What the config file holds.
 *
 * @returns The same values, each converted by its row's `fromConfig`.
 */
export function configurationInOptionUnits(configuration: Configuration): Configuration {
  const converted: Record<string, unknown> = { ...configuration };
  for (const [key, row] of configRows) {
    if ('fromConfig' in row && row.fromConfig && converted[key] !== undefined) {
      converted[key] = row.fromConfig(converted[key] as never);
    }
  }
  return converted;
}
