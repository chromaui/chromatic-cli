import { readFileSync } from 'node:fs';

import { rewriteJson } from './shared';

/**
 * The edit a fix makes to package.json. Only the keys that change are rewritten, so the rest of the
 * file keeps its layout.
 *
 * @param file The package.json to edit.
 * @param change Edits the parsed JSON in place.
 */
export function packageJsonEdit(file: string, change: (json: Record<string, any>) => void) {
  const previous = readFileSync(file, 'utf8');
  const json = JSON.parse(previous);
  change(json);
  return { file, content: rewriteJson(json, previous) };
}
