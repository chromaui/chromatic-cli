/**
 * How a row reads its flag (`fromFlag`) or config file value (`fromConfig`) into `Options`. Each
 * returns `undefined` for an unset value, so the layer below shows through.
 */

export const DEFAULT_LOG_FILE = 'chromatic.log';
export const DEFAULT_DIAGNOSTICS_FILE = 'chromatic-diagnostics.json';
export const DEFAULT_REPORT_FILE = 'chromatic-build-{buildNumber}.xml';
export const DEFAULT_STORYBOOK_LOG_FILE = 'build-storybook.log';
export const DEFAULT_E2E_LOG_FILE = 'build-archive.log';

/**
 * A repeatable flag's values, or none when it's unset or every value is empty.
 *
 * @param value The flag's value or values.
 *
 * @returns The non-empty values, or undefined.
 */
export function listOf(value?: unknown) {
  const values = [value ?? []].flat().filter(Boolean);
  return values.length > 0 ? (values as string[]) : undefined;
}

/**
 * The last value of a flag that can be given more than once but holds one value.
 *
 * @param value The flag's value or values.
 *
 * @returns The last value.
 */
export const lastOf = (value?: unknown) => (Array.isArray(value) ? value.at(-1) : value);

/**
 * A flag whose value is optional, such as `--skip [branch]`: given bare, it's on, and any text,
 * `true` and `false` included, stays text.
 *
 * @param value The flag's value.
 *
 * @returns True for the bare flag, else the value.
 */
export const trueIfEmpty = (value?: unknown) => (value === '' ? true : value);

/**
 * Text the parser read from a flag whose value is optional, with `true` and `false` read as
 * booleans, so `--only-changed=false` isn't a branch glob.
 *
 * @param value The flag's value.
 *
 * @returns The boolean, or the value.
 */
export function booleanIfText(value?: unknown) {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
}

/**
 * A file flag such as `--log-file [filepath]`: given bare, it writes the default file.
 *
 * @param file The default file.
 *
 * @returns The reader.
 */
export const fileIfEmpty = (file: string) => (value?: unknown) => (value === '' ? file : value);

/**
 * A file option that `true` or an empty path turns on with the default file and `false` turns off,
 * as in the config file's `"logFile": true`.
 *
 * @param file The default file.
 *
 * @returns The reader, which keeps `false`, so `--debug` and `--upload-metadata` don't turn the file
 * back on.
 */
export const fileUnlessOff = (file: string) => (value?: unknown) => {
  if (typeof value === 'boolean') return value && file;
  if (typeof value === 'string') return value || file;
  return undefined;
};
