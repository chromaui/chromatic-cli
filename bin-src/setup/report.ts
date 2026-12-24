import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';

import * as clack from '@clack/prompts';

import { CLI_COLORS as color } from '../../node-src/renderer/engine/clack/colors';
import { PICK_IN_TERMINAL } from './apply';
import { type Check, type Fix, fixIds, type Group } from './checks';
import { lineDiff, maskJsonStrings, maskPasswords, maskTokens } from './editPreview';
import { pickFix } from './fixChoices';
import { installDependencies, projectInstall } from './install';
import { answered, isEditableJson, relativeOrDot, shellQuote } from './shared';

const GROUP_TITLES: Record<Group, string> = {
  Loading: 'Project',
  Values: 'Configuration',
  Environment: 'Git and token',
};

const MARKS: Record<Check['status'], string> = {
  pass: color.success('✔'),
  warn: color.warning('▲'),
  fail: color.error('✖'),
  info: color.cta('●'),
};

/**
 * Wraps text to a width, so long titles and details stay inside their box and a list item's lines
 * line up. Color codes don't count toward the width.
 *
 * @param text The text to wrap.
 * @param width The widest a line may be.
 */
function wrap(text: string, width: number) {
  return text.split('\n').flatMap((line) => {
    const lines: string[] = [];
    let current = '';
    for (const word of line.split(' ')) {
      if (current && visible(current) + visible(word) + 1 > width) {
        lines.push(current);
        current = `${line.startsWith('- ') ? '  ' : ''}${word}`;
      } else {
        current = current ? `${current} ${word}` : word;
      }
    }
    return [...lines, current];
  });
}

/**
 * Length as shown in the terminal, without color codes.
 *
 * @param text Text that may hold color codes.
 */
const visible = (text: string) => stripVTControlCharacters(text).length;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Prints each section as its own titled box, with one line per check and its details indented
 * below, so it's clear which section a check belongs to.
 */
export function printChecks(checks: Check[]) {
  // Room for the frame, the box borders and the indent.
  // Clack wraps notes at 80 columns without a terminal, so wrap to the same width here.
  const width = Math.max(40, Math.min(100, (process.stdout.columns || 80) - 14));
  const sections = (Object.keys(GROUP_TITLES) as Group[]).flatMap((group) => {
    const inGroup = checks.filter((c) => c.group === group);
    if (inGroup.length === 0) return [];
    const lines = inGroup.flatMap((check) => {
      // A no-break space keeps the ID on the same line as "fixable:" when the title wraps. A glob in
      // an ID is quoted, so a copied ID reaches doctor as it is.
      const fixable = check.fix
        ? ` ${color.cta(
            `(fixable:\u00A0${fixIds(check.fix)
              .map((id) => shellQuote(id))
              .join(', ')})`
          )}`
        : '';
      const [first, ...rest] = wrap(`${check.title}${fixable}`, width - 2);
      const details = check.detail
        ? wrap(check.detail, width - 2).map((line) => `  ${color.muted(line)}`)
        : [];
      return [`${MARKS[check.status]} ${first}`, ...rest.map((line) => `  ${line}`), ...details];
    });
    return [{ title: `${color.bold(GROUP_TITLES[group])}  ${summarize(inGroup)}`, lines }];
  });

  // Pad every box to the widest one, so the sections line up.
  const widest = Math.max(
    ...sections.flatMap(({ title, lines }) => [
      visible(title) + 2,
      ...lines.map((line) => visible(line)),
    ])
  );
  for (const { title, lines } of sections) {
    const padded = [...lines];
    padded[0] += ' '.repeat(Math.max(0, widest - visible(padded[0])));
    // Details carry their own colors, so don't let Clack dim the whole box.
    clack.note(padded.join('\n'), title, { format: (line) => line });
  }
}

/**
 * One line of counts, such as "4 passed · 2 warnings", leaving out zeros.
 *
 * @returns The colored summary.
 */
export function summarize(checks: Check[]) {
  const count = (status: Check['status']) => checks.filter((c) => c.status === status).length;
  const parts = [
    count('pass') > 0 && color.success(`${count('pass')} passed`),
    count('warn') > 0 && color.warning(plural(count('warn'), 'warning')),
    count('fail') > 0 && color.error(`${count('fail')} failed`),
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(color.muted(' · ')) : color.muted('nothing to check');
}

/**
 * Shows changes to files in a titled box: masked line diffs in a terminal, else only file names.
 *
 * @param title What the change does.
 * @param edits The files and their new content.
 * @param cwd Directory paths are shown relative to.
 * @param secrets Values to hide wherever they appear, such as the token a build from cwd uses.
 * @param terminal Whether someone can answer a prompt, as the command decides it.
 */
export function showEdits(
  title: string,
  edits: { file: string; content: string }[],
  cwd: string,
  secrets: (string | undefined)[] = [],
  terminal = false
) {
  const preview = edits
    .map(({ file, content }) => {
      const name = color.bold(relativeOrDot(cwd, file));
      if (!terminal) return name;
      // eslint-disable-next-line no-restricted-syntax -- Read whatever is at the path, so a folder there fails instead of reading as empty.
      const before = existsSync(file) ? readFileSync(file, 'utf8') : '';
      // By what the file holds, not its name: --config-file can name a JSON file anything.
      const shown = (text: string) =>
        isEditableJson(text) ? maskJsonStrings(text, secrets) : maskPasswords(text);
      const diff = lineDiff(shown(before), shown(content), /\.json[5c]?$/.test(file));
      return `${name}\n${maskTokens(diff, secrets)}`;
    })
    .join('\n\n');
  clack.note(preview, title);
}

interface ApplyOptions {
  cwd: string;
  yes: boolean;
  terminal: boolean;
  /** IDs of fixes to apply without asking, as if their question was answered yes. */
  apply?: Set<string>;
  /** The command that applies one fix by its ID, shown for a fix that yes skips. */
  applyCommand: (id: string) => string;
}

/**
 * Shows a fix's change and asks whether to apply it. For a fix with choices, it shows their
 * warnings and asks which one to apply, or none; for a fix with files to pick, it asks which
 * folders and files. Then it shows the picked fix's change, and asks again for picked files.
 *
 * @param fix The fix.
 * @param options How to apply, as for applyFixes, where yes applies the fix itself without asking.
 * @param options.title The check's title.
 * @param options.skipped IDs of fixes not to offer again, which gets the choices' too.
 *
 * @returns The fix to apply, or undefined.
 */
async function chooseFix(
  fix: Fix,
  options: ApplyOptions & { title: string; skipped: Set<string> }
) {
  const { cwd, yes, terminal, title, skipped } = options;
  if (yes || !(fix.choices || fix.pick)) {
    showEdits(fix.summary, fix.edits, cwd, fix.secrets, terminal);
    const ok = yes || answered(await clack.confirm({ message: fix.question ?? 'Apply this fix?' }));
    return ok ? fix : undefined;
  }
  // A choice turned down isn't offered again when a recheck makes it the fix.
  for (const choice of fix.choices ?? []) skipped.add(choice.fix.id);
  const chosen = await pickFix(fix, title);
  if (!chosen) return undefined;
  showEdits(chosen.summary, chosen.edits, cwd, chosen.secrets, terminal);
  return confirmPicked(fix, chosen);
}

/**
 * Asks once more, after the diff, before writing picked files, because a picker's select-all is
 * one key away. It starts on No, so pressing Enter through every question writes nothing. A
 * picked choice is the answer already.
 *
 * @param fix The fix offered.
 * @param chosen The fix for what was picked.
 *
 * @returns The fix to apply, or undefined.
 */
async function confirmPicked(fix: Fix, chosen: Fix) {
  if (!fix.pick) return chosen;
  const ok = answered(await clack.confirm({ message: `${chosen.summary}?`, initialValue: false }));
  return ok ? chosen : undefined;
}

// The warning of the choice a fix applies, such as a major update's release notes, on its own lines.
const choiceWarning = (fix: Fix) => {
  const warning = fix.choices?.find((choice) => choice.fix.id === fix.id)?.warning;
  return warning ? `${warning}\n` : '';
};

/**
 * Shows the fix --apply named, or the choice of it that it named, and returns it to apply.
 *
 * @param fix The fix.
 * @param apply The IDs named with --apply.
 */
function pickNamed(fix: Fix, apply: Set<string>, options: ApplyOptions) {
  const chosen = fix.choices?.find((choice) => apply.has(choice.fix.id))?.fix ?? fix;
  showEdits(chosen.summary, chosen.edits, options.cwd, chosen.secrets, options.terminal);
  return chosen;
}

/**
 * Offers each fix in turn and applies the ones accepted.
 *
 * @param recheck Runs the checks against the files as they are now.
 * @param options How to apply, as for applyFixes.
 * @param applied Collects the fixes applied, which a cancelled run keeps.
 *
 * @returns The checks after the last fix.
 */
async function offerFixes(recheck: () => Promise<Check[]>, options: ApplyOptions, applied: Fix[]) {
  const offered = new Set<string>();
  for (;;) {
    const checks = await recheck();
    const next = checks.find((c) => c.fix && !offered.has(c.fix.id));
    if (!next?.fix) return checks;
    offered.add(next.fix.id);
    const chosen = await answerFix(next.fix, next.title, options, offered);
    // A fix with nothing selected, such as externals.addUnseen named with --apply, writes nothing.
    if (!chosen || chosen.edits.length === 0) continue;
    for (const { file, content } of chosen.edits) writeFileSync(file, content);
    applied.push(chosen);
    clack.log.success(`Applied: ${chosen.summary}`);
  }
}

/**
 * Answers one fix: naming it with --apply answers its question, with names only --yes applies the
 * other fixes, --yes skips a fix that asks a question, and otherwise doctor asks.
 *
 * @param fix The fix offered.
 * @param title The title of the check that offers it.
 * @param options How to apply, as for applyFixes.
 * @param offered The IDs of the fixes offered so far, which a choice turned down joins.
 *
 * @returns The fix to apply, or undefined to leave it.
 */
async function answerFix(fix: Fix, title: string, options: ApplyOptions, offered: Set<string>) {
  const { yes, apply = new Set(), applyCommand } = options;
  // A named choice, such as chromatic.update:major, is applied in place of the fix it belongs to.
  if (fixIds(fix).some((id) => apply.has(id))) return pickNamed(fix, apply, options);
  if (apply.size > 0 && !yes) return undefined;
  if (fix.question && yes) {
    clack.log.warn(
      `Skipped: ${fix.summary}. It asks: ${fix.question}\n${choiceWarning(fix)}If the answer is yes, ${fix.edits.length > 0 ? `run ${color.cta(applyCommand(fix.id))}` : PICK_IN_TERMINAL}`
    );
    return undefined;
  }
  return chooseFix(fix, { ...options, title, skipped: offered });
}

/**
 * Offers fixes one at a time like storybook automigrate: show the change, ask, write, then check
 * again, so fixes to the same file build on each other. When a fix changes dependencies, the
 * project's install runs once at the end.
 *
 * @param recheck Runs the checks against the files as they are now.
 * @param options How to apply.
 * @param options.cwd Directory paths are shown relative to, and the install runs in.
 * @param options.yes Apply every fix without asking, except those with a question.
 * @param options.terminal Whether someone can answer a prompt; only then do previews show diffs.
 * @param options.apply IDs of fixes to apply without asking, as in offerFixes.
 * @param options.applyCommand The command that applies one fix by its ID, as in offerFixes.
 *
 * @returns The checks after the last fix, and the install's failure when there is one.
 */
export async function applyFixes(recheck: () => Promise<Check[]>, options: ApplyOptions) {
  const applied: Fix[] = [];
  let checks: Check[];
  try {
    checks = await offerFixes(recheck, options, applied);
  } catch (err) {
    // Stopped, such as at a cancelled prompt, after a fix that changed dependencies, so say how to
    // install them.
    if (applied.some((fix) => fix.install)) {
      const { shown } = await projectInstall(options.cwd);
      const where = relativeOrDot(process.cwd(), options.cwd);
      clack.log.warn(
        `package.json keeps the fixes applied so far. Run ${shown}${where === '.' ? '' : ` in ${where}`} to install them.`
      );
    }
    throw err;
  }
  if (!applied.some((fix) => fix.install)) return checks;
  // One install for every fix that changed dependencies, then check what it installed.
  const failed = await installDependencies(options.cwd);
  return [...(await recheck()), ...(failed ? [failed] : [])];
}

/**
 * The closing pointer to Chromatic's agent skills, for a run with nothing failed. Left out in CI,
 * where the output is read for failures, and on failing runs, where it would crowd out the fix.
 *
 * @returns The line, or undefined when it shouldn't show.
 */
export function skillsHint(failed: boolean) {
  if (failed || process.env.CI) return undefined;
  return `Using an AI agent? Give it Chromatic's skills: ${color.cta('https://www.chromatic.com/docs/skills/')}`;
}
