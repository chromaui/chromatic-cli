import * as clack from '@clack/prompts';

import { CLI_COLORS as color } from '../../node-src/renderer/engine/clack/colors';
import { SubcommandFailure } from '../subcommandFailure';
import { type Check, type Fix, fixIds } from './checks';
import { shellQuote } from './shared';

/**
 * What to say instead of an --apply command for a fix that starts with nothing selected, such as
 * externals when no folder of unseen files starts ticked: --apply writes a fix's edits as they
 * are, so only a terminal can pick what it adds.
 */
export const PICK_IN_TERMINAL =
  'nothing starts selected, so run doctor with --fix in a terminal and pick what to add';

/**
 * The command that applies a fix by its ID, or what to do instead when --apply would write nothing.
 *
 * @param fix The fix.
 * @param applyCommand The command that applies one fix by its ID.
 * @param id The ID to name, such as one of the fix's choices.
 *
 * @returns The command, colored, or PICK_IN_TERMINAL.
 */
const applyLater = (fix: Fix, applyCommand: (id: string) => string, id = fix.id) =>
  fix.edits.length > 0 ? color.cta(applyCommand(id)) : PICK_IN_TERMINAL;

/**
 * The fix IDs named with --apply. The parser drops an --apply without an ID, so a bare --apply or
 * --apply= is found in the arguments instead, up to the -- that ends the flags. Like an ID the
 * project doesn't offer, it exits 2.
 *
 * @param argv doctor's arguments.
 * @param apply The values the parser read for --apply.
 *
 * @returns The IDs.
 */
export function appliedIds(argv: string[], apply: unknown[] = []) {
  const end = argv.includes('--') ? argv.indexOf('--') : argv.length;
  const named = argv
    .slice(0, end)
    .filter((a) => a === '--apply' || a.startsWith('--apply=')).length;
  const ids = apply.filter((id): id is string => typeof id === 'string' && id.trim() !== '');
  if (ids.length < Math.max(named, apply.length)) {
    throw new SubcommandFailure(
      '--apply needs the ID of a fix, such as --apply buildScript.add. The report shows each fixable item with its ID.',
      { exitCode: 2 }
    );
  }
  return ids;
}

/**
 * The fixes named with --apply whose change is already in place, such as the build script once it exists.
 * They aren't offered, but naming one again applies nothing and doesn't fail.
 *
 * @param checks The project's checks.
 * @param apply The IDs named with --apply.
 *
 * @returns The IDs, in the order named.
 */
function inPlaceIds(checks: Check[], apply: string[]) {
  const offered = new Set(checks.flatMap((c) => (c.fix ? fixIds(c.fix) : [])));
  const inPlace = new Set(checks.flatMap((c) => c.inPlace ?? []));
  return apply.filter((id) => !offered.has(id) && inPlace.has(id));
}

/**
 * The fixes named with --apply that start with nothing selected, such as externals when no folder
 * of unseen files starts ticked. --apply has nothing to write for them, but naming one doesn't fail.
 *
 * @param checks The project's checks.
 * @param apply The IDs named with --apply.
 *
 * @returns The IDs, in the order named.
 */
function toPickIds(checks: Check[], apply: string[]) {
  const ids = new Set(
    checks.flatMap(({ fix }) => (fix && fix.edits.length === 0 ? fixIds(fix) : []))
  );
  return apply.filter((id) => ids.has(id));
}

/**
 * The fixes named with --apply that are left to apply. It says which are already in place, and
 * which need a pick in a terminal.
 *
 * @param checks The project's checks.
 * @param apply The IDs named with --apply.
 *
 * @returns The IDs that have something to apply.
 */
export function pendingIds(checks: Check[], apply: string[]) {
  const done = inPlaceIds(checks, apply);
  if (done.length > 0) {
    clack.log.info(`Already in place, so there's nothing to apply: ${done.join(', ')}`);
  }
  const toPick = toPickIds(checks, apply);
  if (toPick.length > 0) {
    clack.log.info(`Nothing to apply for ${toPick.join(', ')}: ${PICK_IN_TERMINAL}.`);
  }
  return apply.filter((id) => !done.includes(id) && !toPick.includes(id));
}

/**
 * The failure for --apply naming two different choices of one fix, such as
 * chromatic.update:minor and chromatic.update:major. Doctor won't pick one for the caller, so it
 * applies none of the named fixes. An alias counts as the choice it applies, so chromatic.update
 * with the choice --yes would pick isn't a conflict.
 *
 * @param checks The project's checks before any fix.
 * @param apply The IDs named with --apply.
 *
 * @returns The failure to throw, or undefined when each fix is named with one choice.
 */
export function conflictingChoicesFailure(checks: Check[], apply: string[]) {
  for (const { fix } of checks) {
    if (!fix?.choices) continue;
    const named = fixIds(fix).filter((id) => apply.includes(id));
    const answers = new Set(named.map((id) => (id === fix.alias ? fix.id : id)));
    if (answers.size > 1) {
      return new SubcommandFailure(
        `Didn't apply any fixes: ${named.join(' and ')} are different choices of one fix. Name only the one you want.`,
        { exitCode: 2 }
      );
    }
  }
  return undefined;
}

/**
 * The failure for fixes named with --apply that a project doesn't offer, that aren't already in
 * place, and that don't start with nothing selected. Doctor then applies none of the named fixes,
 * so a run never applies only some of them. For the unseen-file fix, it says how to make the stats
 * file that fix needs when there's none. A fix can appear only once another
 * is applied, such as the build script once storybookConfigDir finds the Storybook, so when other named
 * fixes are offered, it says to apply those first and run doctor again.
 *
 * @param checks The project's checks before any fix.
 * @param apply The IDs named with --apply.
 * @param project The project, as shown to the user.
 * @param applyCommand The command that applies fixes by their IDs.
 *
 * @returns The failure to throw, or undefined when the project offers every named fix.
 */
export function notOfferedFailure(
  checks: Check[],
  apply: string[],
  project: string,
  applyCommand: (...ids: string[]) => string
) {
  const offered = checks.flatMap(({ fix }) => (fix && fix.edits.length > 0 ? fixIds(fix) : []));
  const done = new Set([...inPlaceIds(checks, apply), ...toPickIds(checks, apply)]);
  const missing = apply.filter((id) => !offered.includes(id) && !done.has(id));
  if (missing.length === 0) return undefined;
  const first = apply.filter((id) => offered.includes(id));
  const statsHint = checks.find((check) => check.statsHint)?.statsHint;
  return new SubcommandFailure(
    [
      `Didn't apply any fixes: ${project} doesn't offer ${missing.join(', ')}${first.length > 0 ? ' yet' : ''}.`,
      // The unseen-file check needs the stats file, which the user builds.
      ...(missing.includes('externals.addUnseen') && statsHint
        ? [`externals.addUnseen needs Storybook's stats file. ${statsHint}`]
        : []),
      offered.length > 0
        ? `It offers ${offered.map((id) => shellQuote(id)).join(', ')}.`
        : 'It offers no fixes.',
      ...(first.length > 0
        ? [
            `Some fixes appear only after another is applied. Apply ${first.join(', ')} first with ${applyCommand(...first)}, then run doctor again to see whether it offers ${missing.join(', ')}.`,
          ]
        : []),
    ].join(' '),
    { exitCode: 2 }
  );
}

/**
 * What to print after --apply when the applied fixes made other fixes available, such as the build
 * script once storybookConfigDir finds the Storybook: each new fix with the command that applies it.
 *
 * @param before The project's checks before the fixes.
 * @param after The project's checks after them.
 * @param applyCommand The command that applies one fix by its ID.
 *
 * @returns The message, or undefined when no fix became available.
 */
export function unlockedFixesMessage(
  before: Check[],
  after: Check[],
  applyCommand: (id: string) => string
) {
  const offered = new Set(before.flatMap((c) => (c.fix ? fixIds(c.fix) : [])));
  const unlocked = after.flatMap(({ fix }) =>
    fix && !offered.has(fix.id)
      ? [
          `- ${fix.summary}${fix.question ? `. It asks: ${fix.question}` : ''}\n  ${applyLater(fix, applyCommand)}`,
        ]
      : []
  );
  if (unlocked.length === 0) return undefined;
  return [
    'The fixes you applied made these available. To apply one, run the command below it:',
    ...unlocked,
  ].join('\n');
}

/**
 * Prints what init does instead of applying doctor's fixes, without a terminal or with --yes, as
 * doctor does without --fix: each fix, and each choice --yes never picks, such as a major update,
 * with the command that applies it. Prints nothing when there's no fix.
 *
 * @param checks The project's checks.
 * @param applyCommand The command that applies one fix by its ID.
 */
export function printFixCommands(checks: Check[], applyCommand: (id: string) => string) {
  const item = (title: string, fix: Fix, warning?: string) =>
    [`- ${title}`, ...(warning?.split('\n') ?? []), applyLater(fix, applyCommand)].join('\n  ');
  const items = checks.flatMap(({ fix }) =>
    fix
      ? [
          item(
            `${fix.summary}${fix.question ? `. It asks: ${fix.question}` : ''}`,
            fix,
            fix.choices?.find((choice) => choice.fix.id === fix.id)?.warning
          ),
          ...(fix.choices ?? [])
            .filter((choice) => choice.warning && choice.fix.id !== fix.id)
            .map((choice) => item(choice.label, choice.fix, choice.warning)),
        ]
      : []
  );
  if (items.length === 0) return;
  clack.log.warn(
    [
      "Didn't apply doctor's fixes: without a terminal, or with --yes, init only reports them. To apply one, run the command below it:",
      ...items,
    ].join('\n')
  );
}

/**
 * What to print when doctor can't ask to confirm fixes: the command that applies the ones that
 * ask no question, and each question, or choice --yes never picks, with the command that applies it.
 *
 * @param checks The project's checks.
 * @param rerun The command that applies every fix that asks no question.
 * @param applyCommand The command that applies one fix by its ID.
 *
 * @returns The message.
 */
export function skippedFixesMessage(
  checks: Check[],
  rerun: string,
  applyCommand: (id: string) => string
) {
  const item = (question: string, fix: Fix, warning?: string) =>
    [`- ${question}`, ...(warning?.split('\n') ?? []), applyLater(fix, applyCommand)].join('\n  ');
  // Fixes that ask a question, and choices --yes never picks, such as a major update.
  const asked = checks.flatMap(({ fix }) => [
    ...(fix?.question
      ? [item(fix.question, fix, fix.choices?.find((c) => c.fix.id === fix.id)?.warning)]
      : []),
    ...(fix?.choices ?? [])
      .filter((choice) => choice.warning && choice.fix.id !== fix?.id)
      .map((choice) => item(`${choice.label}?`, choice.fix, choice.warning)),
  ]);
  return [
    "Didn't apply fixes: doctor can't ask to confirm them (no terminal, CI, --ci, --debug or --no-interactive).",
    ...(checks.some((c) => c.fix && !c.fix.question)
      ? [`Run ${color.cta(rerun)} to apply the ones that ask no question.`]
      : []),
    ...(asked.length > 0
      ? ['Each of these asks a question. If the answer is yes, run the command below it:']
      : []),
    ...asked,
  ].join('\n');
}
