import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import type { Check } from './checks';
import { findTestConfig } from './detect';
import { configFix, DoctorInput } from './doctorInput';
import { onlyChangedScript } from './scriptTurboSnap';
import { withQuestion } from './valueChecks';

const VITEST_CONFIG = /^vite(?:st)?\.config\.[cm]?[jt]s$/;

/**
 * Whether the Vitest config sets chromaticPlugin's turboSnap option, without which the tests write
 * nothing for TurboSnap to read and a build with onlyChanged fails.
 *
 * @param cwd The project's directory.
 *
 * @returns The config file that calls chromaticPlugin, and true or false when its options say.
 * Only the file when doctor can't tell, such as when the options are in a variable; no file when
 * there's no Vitest config.
 */
function vitestTurboSnap(cwd: string) {
  const files = readdirSync(cwd)
    .filter((name) => VITEST_CONFIG.test(name))
    .sort()
    .reverse();
  for (const file of files) {
    const text = readFileSync(path.join(cwd, file), 'utf8');
    // Only options written out in full say; chromaticPlugin(options) is read on the next file.
    const call = /chromaticPlugin\(\s*(\{[^{}]*\})?\s*\)/.exec(text);
    if (!call) continue;
    const [, options = '{}'] = call;
    // A comment or a spread can hide or override turboSnap.
    if (/\/\/|\/\*|\.\.\./.test(options)) return { file };
    const value = /\bturboSnap\b\s*(?::([^,}]*))?/.exec(options);
    if (!value) return { file, turboSnap: false };
    // Shorthand, a variable or an expression, such as isCI, which only CI knows.
    const literal = (value[1] || '').trim();
    if (literal !== 'true' && literal !== 'false') return { file };
    return { file, turboSnap: literal === 'true' };
  }
  return { file: files[0] };
}

// The folder Vitest runs from, which may be above the project, such as a repo-root config with
// test.projects.
const vitestFolder = (input: DoctorInput) =>
  path.dirname(findTestConfig('vitest', input.cwd, input.gitRoot) ?? path.join(input.cwd, '-'));

/**
 * The fix that turns TurboSnap on for Vitest, which stays off until onlyChanged is set. It's
 * offered only when the tests write what TurboSnap reads.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The fix, with a question when doctor can't tell; undefined when chromaticPlugin doesn't
 * set turboSnap: true or there's no Vitest config.
 */
function vitestTurnOnFix(input: DoctorInput) {
  const { file, turboSnap } = vitestTurboSnap(vitestFolder(input));
  if (!file || turboSnap === false) return undefined;
  const fix = configFix(
    input,
    'onlyChanged',
    'onlyChanged.enable',
    'Turn on TurboSnap with "onlyChanged": true',
    (json) => {
      json.onlyChanged = true;
    },
    { adds: true }
  );
  return turboSnap
    ? fix
    : withQuestion(fix, 'Does chromaticPlugin in your Vitest config set turboSnap: true?');
}

/**
 * What a Vitest project needs before TurboSnap can work, when its config says it's missing.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The sentence for the check's detail, or an empty string.
 */
export function vitestPluginNote(input: DoctorInput) {
  if (!input.options.vitest) return '';
  const { file, turboSnap } = vitestTurboSnap(vitestFolder(input));
  return turboSnap === false
    ? `chromaticPlugin in ${file} doesn't set turboSnap: true, so the tests write nothing for TurboSnap to read and a build with onlyChanged fails. Add turboSnap: true to it.`
    : '';
}

/**
 * The check for a Vitest project whose config file and flags don't set onlyChanged. TurboSnap
 * needs project changes for Vitest, so it stays off until a package script or onlyChanged turns it on.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The check.
 */
export function vitestOffCheck(input: DoctorInput): Check {
  const script = onlyChangedScript(input);
  if (script) {
    return {
      group: 'Values',
      status: 'pass',
      title: `TurboSnap is set in the "${script}" script`,
      inPlace: ['onlyChanged.enable'],
    };
  }
  const note = vitestPluginNote(input);
  return {
    group: 'Values',
    status: 'warn',
    title: 'TurboSnap is off for Vitest until you turn it on',
    detail: `Set "onlyChanged": true to skip tests your code changes could not have affected.${note ? ` ${note}` : ''}`,
    fix: vitestTurnOnFix(input),
  };
}
