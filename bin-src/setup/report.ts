import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';

import * as clack from '@clack/prompts';

import type { Check, Fix, Group } from './checks';
import { lineDiff, maskTokens } from './editPreview';
import { pickFix } from './fixChoices';
import { installDependencies, projectInstall } from './install';
import { answered, color, relativeOrDot } from './shared';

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
 * Wraps text to a width, so long details stay inside their box and a list item's lines line up.
 *
 * @param text The text to wrap.
 * @param width The widest a line may be.
 *
 * @returns The wrapped lines.
 */
function wrap(text: string, width: number) {
  return text.split('\n').flatMap((line) => {
    const lines: string[] = [];
    let current = '';
    for (const word of line.split(' ')) {
      if (current && current.length + word.length + 1 > width) {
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
 *
 * @returns The number of visible characters.
 */
const visible = (text: string) => stripVTControlCharacters(text).length;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Prints each section as its own titled box, with one line per check and its details indented
 * below, so it's clear which section a check belongs to.
 *
 * @param checks Results from runChecks.
 */
export function printChecks(checks: Check[]) {
  // Room for the frame, the box borders and the indent.
  // Clack wraps notes at 80 columns without a terminal, so wrap to the same width here.
  const width = Math.max(40, Math.min(100, (process.stdout.columns || 80) - 14));
  const sections = (Object.keys(GROUP_TITLES) as Group[]).flatMap((group) => {
    const inGroup = checks.filter((c) => c.group === group);
    if (inGroup.length === 0) return [];
    const lines = inGroup.flatMap((check) => {
      const fixable = check.fix ? color.cta(' (fixable)') : '';
      const details = check.detail
        ? wrap(check.detail, width - 2).map((line) => `  ${color.muted(line)}`)
        : [];
      return [`${MARKS[check.status]} ${check.title}${fixable}`, ...details];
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
 * @param checks The checks to count.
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
 * @param secrets Values to hide wherever they appear.
 * @param terminal Whether someone can answer a prompt, as the command decides it.
 */
export function showEdits(
  title: string,
  edits: { file: string; content: string }[],
  cwd: string,
  secrets: string[] = [],
  terminal = false
) {
  const preview = edits
    .map(({ file, content }) => {
      const name = color.bold(relativeOrDot(cwd, file));
      if (!terminal) return name;
      const before = existsSync(file) ? readFileSync(file, 'utf8') : '';
      return `${name}\n${maskTokens(lineDiff(before, content, /\.json[5c]?$/.test(file)), secrets)}`;
    })
    .join('\n\n');
  clack.note(preview, title);
}

interface ApplyOptions {
  cwd: string;
  yes: boolean;
  terminal: boolean;
}

/**
 * Shows a fix's change and asks whether to apply it. For a fix with choices, it shows their
 * warnings and asks which one to apply, or none; for a fix with files to pick, it asks which
 * folders and files. Then it shows the picked fix's change, and asks again for picked files.
 *
 * @param fix The fix.
 * @param options How to apply, as for applyFixes, where yes applies the fix itself without asking.
 * @param options.title The check's title.
 * @param options.skipped Summaries of fixes not to offer again, which gets the choices' too.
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
  for (const choice of fix.choices ?? []) skipped.add(choice.fix.summary);
  const chosen = await pickFix(fix, title);
  if (!chosen) return undefined;
  showEdits(chosen.summary, chosen.edits, cwd, chosen.secrets, terminal);
  return confirmPicked(fix, chosen);
}

/**
 * Asks once more, after the diff, before writing picked files, because a picker's select-all is
 * one key away. A picked choice is the answer already.
 *
 * @param fix The fix offered.
 * @param chosen The fix for what was picked.
 *
 * @returns The fix to apply, or undefined.
 */
async function confirmPicked(fix: Fix, chosen: Fix) {
  if (!fix.pick) return chosen;
  return answered(await clack.confirm({ message: `${chosen.summary}?` })) ? chosen : undefined;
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
  const skipped = new Set<string>();
  for (;;) {
    const checks = await recheck();
    const next = checks.find((c) => c.fix && !skipped.has(c.fix.summary));
    if (!next?.fix) return checks;
    const { fix } = next;
    skipped.add(fix.summary);
    if (fix.question && options.yes) {
      clack.log.warn(
        `Skipped: ${fix.summary}. Run ${color.cta('npx chromatic doctor --fix')} in a terminal to answer: ${fix.question}`
      );
      continue;
    }
    const chosen = await chooseFix(fix, { ...options, title: next.title, skipped });
    if (!chosen) continue;
    for (const { file, content } of chosen.edits) writeFileSync(file, content);
    applied.push(chosen);
    clack.log.success(`Applied: ${chosen.summary}`);
  }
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
 *
 * @returns The checks after the last fix, and the install's failure when there is one.
 */
export async function applyFixes(recheck: () => Promise<Check[]>, options: ApplyOptions) {
  const applied: Fix[] = [];
  let checks: Check[];
  try {
    checks = await offerFixes(recheck, options, applied);
  } catch (err) {
    // Cancelled after a fix that changed dependencies, so say how to install them.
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
 * @param failed Whether a check failed.
 *
 * @returns The line, or undefined when it shouldn't show.
 */
export function skillsHint(failed: boolean) {
  if (failed || process.env.CI) return undefined;
  return `Using an AI agent? Give it Chromatic's skills: ${color.cta('https://www.chromatic.com/docs/skills/')}`;
}
