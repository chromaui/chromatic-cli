import { existsSync, readFileSync } from 'fs';
import JSON5 from 'json5';
import { z, ZodError } from 'zod';

import { MINIMUM_GIT_TIMEOUT_SECONDS } from '../git/constants';
import { invalidConfigurationFile } from '../ui/messages/errors/invalidConfigurationFile';
import { missingConfigurationFile } from '../ui/messages/errors/missingConfigurationFile';
import { unparseableConfigurationFile } from '../ui/messages/errors/unparseableConfigurationFile';

const configurationSchema = z
  .object({
    $schema: z.string(),

    projectId: z.string(),
    projectToken: z.string(), // deprecated

    onlyChanged: z.union([z.string(), z.boolean()]),
    onlyStoryFiles: z.array(z.string()),
    onlyStoryNames: z.array(z.string()),
    traceChanged: z.union([z.string(), z.boolean()]),
    untraced: z.array(z.string()),
    externals: z.array(z.string()),
    debug: z.boolean(),
    diagnosticsFile: z.union([z.string(), z.boolean()]),
    fileHashing: z.boolean().default(true),
    junitReport: z.union([z.string(), z.boolean()]),
    zip: z.boolean(),
    autoAcceptChanges: z.union([z.string(), z.boolean()]),
    exitZeroOnChanges: z.union([z.string(), z.boolean()]),
    exitOnceUploaded: z.union([z.string(), z.boolean()]),
    ignoreLastBuildOnBranch: z.string(),
    gitTimeout: z.number().min(MINIMUM_GIT_TIMEOUT_SECONDS).optional(),

    buildScriptName: z.string(),
    buildCommand: z.string(),
    playwright: z.boolean(),
    cypress: z.boolean(),
    vitest: z.boolean(),
    outputDir: z.string(),
    skip: z.union([z.string(), z.boolean()]),
    skipUpdateCheck: z.boolean(),

    storybookBuildDir: z.string(),
    storybookBaseDir: z.string(),
    storybookConfigDir: z.string(),
    storybookLogFile: z.union([z.string(), z.boolean()]),
    logFile: z.union([z.string(), z.boolean()]),
    uploadMetadata: z.boolean(),

    reactNative: z
      .object({
        iosBuildCommand: z.string(),
        androidBuildCommand: z.string(),
        androidBuildArchitectures: z.array(z.string()),
        excludeStoryIds: z.array(z.string()),
      })
      .partial(),
  })
  .partial()
  .strict();

export type Configuration = z.infer<typeof configurationSchema>;

/**
 * An explicit path always wins, even if it doesn't exist; otherwise the first
 * default that exists, or undefined.
 *
 * @param configFile The path to a custom config file (outside of the normal chromatic.config.json
 * file)
 *
 * @returns The name of the config file to use, or undefined if none was specified and no default
 * exists
 */
function resolveConfigFileName(configFile?: string): string | undefined {
  return (
    configFile ||
    ['chromatic.config.json', 'chromatic.config.jsonc', 'chromatic.config.json5'].find((f) =>
      existsSync(f)
    )
  );
}

/**
 * Parse configuration details from a local config file (typically chromatic.config.json, but can
 * also use the JSON5 .jsonc and .json5 extensions. If more than one file is present, then the .json
 * one will take precedence.
 *
 * @param configFile The path to a custom config file (outside of the normal chromatic.config.json
 * file)
 *
 * @returns A parsed configuration object from the local config file.
 */
export async function getConfiguration(
  configFile?: string
): Promise<Configuration & { configFile?: string }> {
  const usedConfigFile = resolveConfigFileName(configFile);
  // No explicit config file and no default config file exists
  if (!usedConfigFile) return {};

  try {
    const rawJson = readFileSync(usedConfigFile, 'utf8');
    const configuration = configurationSchema.parse(JSON5.parse(rawJson));
    return { configFile: usedConfigFile, ...configuration };
  } catch (err) {
    // Config file does not exist
    if (errIsNotExists(err)) {
      throw new Error(missingConfigurationFile(usedConfigFile));
    }
    if (err instanceof SyntaxError) {
      throw new TypeError(unparseableConfigurationFile(usedConfigFile, err));
    }
    if (err instanceof ZodError) {
      throw new TypeError(invalidConfigurationFile(usedConfigFile, err, suggestKnownKeys(err)));
    }
    throw err;
  }
}

/**
 * For each unknown top-level key, the known keys it was likely meant to be.
 *
 * @param err The error from parsing the configuration file.
 *
 * @returns A map of each unknown key that has a suggestion to its suggested keys.
 */
function suggestKnownKeys(err: ZodError) {
  const knownKeys = Object.keys(configurationSchema.shape);
  const suggestions: Record<string, string[]> = {};
  for (const issue of err.issues) {
    if (issue.code !== 'unrecognized_keys' || issue.path.length > 0) continue;
    for (const key of issue.keys) {
      const similar = suggestSimilar(key, knownKeys);
      if (similar.length > 0) suggestions[key] = similar;
    }
  }
  return suggestions;
}

/*!
 * Commander's rule for suggesting a similar option, so flag and config key suggestions agree.
 * Commander doesn't export it, so `suggestSimilar` and `editDistance` below are adapted from
 * lib/suggestSimilar.js in commander 14.0.3, under its MIT License:
 *
 * Copyright (c) 2011 TJ Holowaychuk <tj@vision-media.ca>
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software
 * and associated documentation files (the 'Software'), to deal in the Software without
 * restriction, including without limitation the rights to use, copy, modify, merge, publish,
 * distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
 * Software is furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or
 * substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED 'AS IS', WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
 * BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
 * NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
 * DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */
const MAX_DISTANCE = 3;
const MIN_SIMILARITY = 0.4;

/**
 * The closest candidates to a word, by edit distance of at most 3 and similarity above 0.4.
 *
 * @param word The unknown word.
 * @param candidates The known words.
 *
 * @returns Every candidate at the best edit distance, sorted, or an empty list.
 */
function suggestSimilar(word: string, candidates: string[]) {
  let similar: string[] = [];
  let bestDistance = MAX_DISTANCE;
  for (const candidate of candidates) {
    if (candidate.length <= 1) continue;
    const distance = editDistance(word, candidate);
    const length = Math.max(word.length, candidate.length);
    if ((length - distance) / length <= MIN_SIMILARITY) continue;
    if (distance < bestDistance) {
      bestDistance = distance;
      similar = [candidate];
    } else if (distance === bestDistance) {
      similar.push(candidate);
    }
  }
  return similar.sort((a, b) => a.localeCompare(b));
}

/**
 * Optimal string alignment distance: insertions, deletions, substitutions and adjacent
 * transpositions, with no substring edited more than once.
 *
 * @param a One word.
 * @param b The other word.
 *
 * @returns The number of edits between them, or the longer length when they differ in length by
 * more than the maximum distance.
 */
function editDistance(a: string, b: string) {
  if (Math.abs(a.length - b.length) > MAX_DISTANCE) return Math.max(a.length, b.length);

  // d[row][column] is the distance between the first `row` letters of a and the first `column` of b
  const d = Array.from({ length: a.length + 1 }, (_, row) =>
    Array.from({ length: b.length + 1 }, (_, column) => (row === 0 ? column : row))
  );
  for (let row = 1; row <= a.length; row++) {
    for (let column = 1; column <= b.length; column++) {
      const cost = a[row - 1] === b[column - 1] ? 0 : 1;
      d[row][column] = Math.min(
        d[row - 1][column] + 1, // deletion
        d[row][column - 1] + 1, // insertion
        d[row - 1][column - 1] + cost // substitution
      );
      const transposed =
        row > 1 && column > 1 && a[row - 1] === b[column - 2] && a[row - 2] === b[column - 1];
      if (transposed) d[row][column] = Math.min(d[row][column], d[row - 2][column - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

function errIsNotExists(err: Error) {
  // Node includes ENOENT in message
  // bun includes it in the  name
  // toString is the shortest check for both
  return err.toString().includes('ENOENT');
}
