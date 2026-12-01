import * as clack from '@clack/prompts';

import type { FilePick, Fix, FixChoice } from './checks';
import { answered } from './shared';

const folderLabel = (folder: string, count: number) =>
  `${folder === '.' ? 'repository root' : `${folder}/`} (${count === 1 ? '1 file' : `${count} files`})`;

/**
 * Asks which folders' files to use, starting with the ticked ones, then whether to pick
 * individual files in them, which start ticked too.
 *
 * @param pick The folders and the fix for the files picked.
 * @param pick.message Asked above the folders.
 * @param pick.folders The folders, their files, and whether each starts ticked.
 * @param pick.fixFor The fix for the files picked.
 *
 * @returns The fix for the picked files, or undefined for none.
 */
async function pickFiles({ message, folders, fixFor }: FilePick) {
  const picked = answered(
    await clack.multiselect({
      message,
      options: folders.map(({ folder, files }) => ({
        value: folder,
        label: folderLabel(folder, files.length),
      })),
      initialValues: folders.filter(({ ticked }) => ticked).map(({ folder }) => folder),
      required: false,
    })
  );
  let files = folders.filter(({ folder }) => picked.includes(folder)).flatMap((f) => f.files);
  if (files.length === 0) return undefined;
  const filter = answered(
    await clack.confirm({ message: 'Pick individual files in those folders?', initialValue: false })
  );
  if (filter) {
    files = answered(
      await clack.multiselect({
        message: 'Which files?',
        options: files.map((file) => ({ value: file, label: file })),
        initialValues: files,
        required: false,
      })
    );
  }
  return files.length > 0 ? fixFor(files) : undefined;
}

/**
 * Shows the choices' warnings, such as release notes, and asks which one to apply.
 *
 * @param choices The fix's choices.
 * @param title The check's title, which says what the choice is about.
 *
 * @returns The chosen fix, or undefined for none.
 */
async function pickChoice(choices: FixChoice[], title: string) {
  for (const { warning } of choices) if (warning) clack.log.warn(warning);
  const key = answered(
    await clack.select({
      message: `${title}. Which fix should doctor apply?`,
      // Start on the first choice without a warning, such as an update within the major version.
      initialValue: choices.find((choice) => !choice.warning)?.key ?? '',
      options: [
        ...choices.map((choice) => ({ value: choice.key, label: choice.label })),
        { value: '', label: 'Nothing' },
      ],
    })
  );
  return choices.find((choice) => choice.key === key)?.fix;
}

/**
 * Asks which version of a fix to apply: the folders and files of a fix with files to pick, or one
 * of its choices.
 *
 * @param fix A fix with files to pick or choices.
 * @param title The check's title, which says what the choice is about.
 *
 * @returns The picked fix, or undefined for none.
 */
export function pickFix(fix: Fix, title: string) {
  return fix.pick ? pickFiles(fix.pick) : pickChoice(fix.choices ?? [], title);
}
