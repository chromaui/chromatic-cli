import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import * as clack from '@clack/prompts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { notOfferedFailure, pendingIds, PICK_IN_TERMINAL, skippedFixesMessage } from './apply';
import type { Check } from './checks';
import { applyFixes } from './report';

// Git runs for real through execa, so only the package manager's commands are faked.
vi.mock('execa', async (importOriginal) => {
  const actual: Record<string, any> = await importOriginal();
  return {
    ...actual,
    execa: vi.fn((file: string, ...rest: unknown[]) =>
      file === 'git' ? actual.execa(file, ...rest) : undefined
    ),
  };
});
vi.mock('@clack/prompts', async (importOriginal) => {
  const original = await importOriginal<typeof import('@clack/prompts')>();
  // A test cancels a prompt by answering any symbol.
  return {
    ...original,
    note: vi.fn(),
    confirm: vi.fn(),
    multiselect: vi.fn(),
    select: vi.fn(),
    isCancel: (value: unknown) => typeof value === 'symbol',
  };
});

let root: string | undefined;
const applyCommand = (id: string) => `npx chromatic doctor --apply ${id}`;

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = undefined;
});

// A chromatic update with major, minor and patch choices, in a new folder.
const updates = () => {
  root = mkdtempSync(path.join(tmpdir(), 'chromatic-choices-'));
  vi.mocked(clack.select).mockClear();
  const file = path.join(root, 'package.json');
  const update = (to: string) => ({
    id: `update:${to}`,
    summary: `Update to ${to}`,
    edits: [{ file, content: to }],
  });
  const major = {
    key: 'major',
    label: 'Major',
    warning: 'Read the release notes',
    fix: update('major'),
  };
  // Like the version check, it reads package.json again on each recheck. This one models a
  // recheck where only the major is left after the update, as a fix with a question.
  const recheck = async (): Promise<Check[]> => {
    const now = existsSync(file) ? readFileSync(file, 'utf8') : 'old';
    let fix: Check['fix'];
    if (now === 'old') {
      fix = {
        ...update('minor'),
        alias: 'update',
        choices: [
          major,
          ...['minor', 'patch'].map((key) => ({ key, label: key, fix: update(key) })),
        ],
      };
    } else if (now !== 'major') {
      fix = { ...major.fix, question: 'Update across a major version?', choices: [major] };
    }
    return [{ group: 'Loading', status: 'warn', title: 'Behind', fix }];
  };
  return { directory: root, file, recheck };
};

describe('applyFixes with choices', () => {
  it('applies the choice picked in a terminal, or nothing, and --yes applies the fix itself', async () => {
    const { directory, file, recheck } = updates();
    // Without a terminal, the major that --yes never picks is listed with its warning and command;
    // the minor and patch updates aren't, as --fix --yes applies them.
    const listed = async () =>
      stripVTControlCharacters(skippedFixesMessage(await recheck(), 'rerun', applyCommand));
    expect(await listed()).toContain(
      '- Major?\n  Read the release notes\n  npx chromatic doctor --apply update:major'
    );
    expect(await listed()).not.toMatch(/update:(minor|patch)/);

    vi.mocked(clack.select).mockResolvedValueOnce('patch');
    await applyFixes(recheck, { cwd: directory, yes: false, terminal: true, applyCommand });
    expect(readFileSync(file, 'utf8')).toBe('patch');
    // With only the major left, it's listed once, as the question, still with its warning.
    expect(await listed()).toContain(
      '- Update across a major version?\n  Read the release notes\n  npx chromatic doctor --apply update:major'
    );
    expect(await listed()).not.toContain('- Major?');
    // The select starts on the first choice without a warning, never on the major, and offers
    // Nothing last, the '' answer below.
    expect(clack.select).toHaveBeenCalledWith(
      expect.objectContaining({
        initialValue: 'minor',
        options: [
          { value: 'major', label: 'Major' },
          { value: 'minor', label: 'minor' },
          { value: 'patch', label: 'patch' },
          { value: '', label: 'Nothing' },
        ],
      })
    );
    // The major, turned down in that choice, isn't offered again after the recheck, by any prompt.
    expect(clack.select).toHaveBeenCalledOnce();
    expect(clack.confirm).not.toHaveBeenCalled();

    rmSync(file);
    vi.mocked(clack.select).mockResolvedValueOnce('');
    await applyFixes(recheck, { cwd: directory, yes: false, terminal: true, applyCommand });
    expect(existsSync(file)).toBe(false);

    const warn = vi.spyOn(clack.log, 'warn').mockClear();
    await applyFixes(recheck, { cwd: directory, yes: true, terminal: false, applyCommand });
    expect(readFileSync(file, 'utf8')).toBe('minor');
    expect(clack.select).toHaveBeenCalledTimes(2);
    // --yes skips the major left after the recheck, and prints its warning and command.
    expect(stripVTControlCharacters(String(warn.mock.calls.at(-1)?.[0]))).toContain(
      'Read the release notes\nIf the answer is yes, run npx chromatic doctor --apply update:major'
    );
  });

  it('applies a choice --apply names, or with its alias the fix --yes picks, without the select', async () => {
    const { directory, file, recheck } = updates();
    const success = vi.spyOn(clack.log, 'success').mockClear();
    const apply = (id: string) =>
      applyFixes(recheck, {
        cwd: directory,
        yes: false,
        terminal: false,
        apply: new Set([id]),
        applyCommand,
      });

    await apply('update:major');
    expect(readFileSync(file, 'utf8')).toBe('major');
    expect(success.mock.calls.map(([message]) => message)).toEqual(['Applied: Update to major']);

    // The alias names the fix itself, never a choice such as the major.
    rmSync(file);
    await apply('update');
    expect(readFileSync(file, 'utf8')).toBe('minor');
    expect(clack.select).not.toHaveBeenCalled();
  });
});

describe('a fix that starts with nothing selected', () => {
  it('applies nothing by ID without failing, and points to a terminal instead of an --apply command', async () => {
    root = mkdtempSync(path.join(tmpdir(), 'chromatic-pick-'));
    const file = path.join(root, 'chromatic.config.json');
    const checks: Check[] = [
      {
        group: 'Values',
        status: 'info',
        title: 'Files outside the graph',
        fix: { id: 'pick.add', summary: 'Add files', edits: [], question: 'Add them?' },
      },
      {
        group: 'Values',
        status: 'warn',
        title: 'Plain',
        fix: { id: 'plain.change', summary: 'Change', edits: [{ file, content: '{}\n' }] },
      },
    ];

    expect(
      notOfferedFailure(checks, ['pick.add', 'plain.change'], '.', applyCommand)
    ).toBeUndefined();
    expect(notOfferedFailure(checks, ['pick.add'], '.', applyCommand)).toBeUndefined();
    // Another ID the project doesn't offer still fails, and only that one is named.
    const failure = notOfferedFailure(checks, ['pick.add', 'nope.fix'], '.', applyCommand);
    expect(failure).toMatchObject({ exitCode: 2 });
    expect(failure?.message).toContain("Didn't apply any fixes: . doesn't offer nope.fix.");

    const info = vi.spyOn(clack.log, 'info').mockClear();
    expect(pendingIds(checks, ['pick.add', 'plain.change'])).toEqual(['plain.change']);
    expect(info.mock.calls.map(([message]) => message)).toEqual([
      `Nothing to apply for pick.add: ${PICK_IN_TERMINAL}.`,
    ]);

    const listed = stripVTControlCharacters(skippedFixesMessage(checks, 'rerun', applyCommand));
    expect(listed).toContain(`- Add them?\n  ${PICK_IN_TERMINAL}`);
    expect(listed).not.toContain('--apply pick.add');

    // Named with a fix that has something to apply, it isn't reported as applied.
    const success = vi.spyOn(clack.log, 'success').mockClear();
    await applyFixes(async () => checks, {
      cwd: root,
      yes: false,
      terminal: false,
      apply: new Set(['pick.add', 'plain.change']),
      applyCommand,
    });
    expect(success.mock.calls.map(([message]) => message)).toEqual(['Applied: Change']);
    writeFileSync(file, '{}\n');

    const warn = vi.spyOn(clack.log, 'warn').mockClear();
    await applyFixes(async () => checks, { cwd: root, yes: true, terminal: false, applyCommand });
    expect(stripVTControlCharacters(String(warn.mock.calls[0][0]))).toContain(
      `If the answer is yes, ${PICK_IN_TERMINAL}`
    );
    expect(readFileSync(file, 'utf8')).toBe('{}\n');
  });
});

// Files to pick in two folders, src ticked and docs not, as the unseen-file check offers them.
function filesToPick() {
  const directory = mkdtempSync(path.join(tmpdir(), 'chromatic-pick-'));
  root = directory;
  const file = path.join(directory, 'config.json');
  const written = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []);
  const fixFor = (files: string[]) => ({
    id: 'files.add',
    summary: `Add ${files.length} files`,
    edits: [{ file, content: JSON.stringify([...written(), ...files]) }],
  });
  const folders = [
    { folder: 'src', files: ['src/a.scss', 'src/b.scss'], ticked: true },
    { folder: 'docs', files: ['docs/c.png'], ticked: false },
  ];
  // Like the unseen-file check, a recheck lists what's still unwritten, with the same ID.
  const recheck = async (): Promise<Check[]> => {
    const left = folders
      .map((f) => ({ ...f, files: f.files.filter((name) => !written().includes(name)) }))
      .filter((f) => f.files.length > 0);
    const fix = {
      id: 'files.add',
      summary: 'Add files',
      edits: fixFor(left.filter((f) => f.ticked).flatMap((f) => f.files)).edits,
      question: 'Does it read these?',
      pick: { message: 'Which folders?', folders: left, fixFor },
    };
    return left.length > 0 ? [{ group: 'Values', status: 'info', title: 'Unseen', fix }] : [];
  };
  return { directory, file, written, recheck };
}

describe('applyFixes with files to pick', () => {
  it('writes only the folders and files picked, and offers the rest no more', async () => {
    const { directory, file, written, recheck } = filesToPick();

    // The folders start as ticked; the user keeps src, declines the file step, confirms, and src
    // is written.
    vi.mocked(clack.multiselect).mockResolvedValueOnce(['src']);
    vi.mocked(clack.confirm).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await applyFixes(recheck, { cwd: directory, yes: false, terminal: true, applyCommand });
    expect(clack.multiselect).toHaveBeenCalledWith(
      expect.objectContaining({ initialValues: ['src'] })
    );
    expect(written()).toEqual(['src/a.scss', 'src/b.scss']);
    expect(clack.confirm).toHaveBeenCalledWith(expect.objectContaining({ initialValue: false }));
    // docs, left unticked, isn't offered again after the recheck.
    expect(clack.multiselect).toHaveBeenCalledOnce();

    // Picking files, which all start ticked, writes only the ones left ticked.
    rmSync(file);
    vi.mocked(clack.multiselect)
      .mockResolvedValueOnce(['src', 'docs'])
      .mockResolvedValueOnce(['src/b.scss', 'docs/c.png']);
    vi.mocked(clack.confirm).mockResolvedValueOnce(true).mockResolvedValueOnce(true);
    await applyFixes(recheck, { cwd: directory, yes: false, terminal: true, applyCommand });
    expect(clack.multiselect).toHaveBeenLastCalledWith(
      expect.objectContaining({ initialValues: ['src/a.scss', 'src/b.scss', 'docs/c.png'] })
    );
    expect(written()).toEqual(['src/b.scss', 'docs/c.png']);

    // No folder picked, or every file unticked, writes nothing, and --yes skips the question
    // without asking. Both prompts take an empty answer, so a user can turn the fix down.
    rmSync(file);
    vi.mocked(clack.multiselect)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(['src'])
      .mockResolvedValueOnce([]);
    vi.mocked(clack.confirm).mockResolvedValueOnce(true);
    await applyFixes(recheck, { cwd: directory, yes: false, terminal: true, applyCommand });
    await applyFixes(recheck, { cwd: directory, yes: false, terminal: true, applyCommand });
    await applyFixes(recheck, { cwd: directory, yes: true, terminal: false, applyCommand });
    expect(existsSync(file)).toBe(false);
    expect(clack.multiselect).toHaveBeenCalledTimes(6);
    for (const [prompt] of vi.mocked(clack.multiselect).mock.calls) {
      expect(prompt).toMatchObject({ required: false });
    }
  });

  it('asks once more after the diff, and writes nothing when that is turned down', async () => {
    const { directory, file, recheck } = filesToPick();

    // Every folder picked, as select-all does, and the file step declined. When the last question
    // comes, the diff with every picked path is already on screen and nothing is written yet.
    vi.mocked(clack.note).mockClear();
    vi.mocked(clack.multiselect).mockResolvedValueOnce(['src', 'docs']);
    vi.mocked(clack.confirm)
      .mockResolvedValueOnce(false)
      .mockImplementationOnce(async () => {
        const shown = vi.mocked(clack.note).mock.calls.map(([text]) => String(text));
        for (const name of ['src/a.scss', 'src/b.scss', 'docs/c.png']) {
          expect(shown.some((text) => text.includes(name))).toBe(true);
        }
        expect(existsSync(file)).toBe(false);
        return false;
      });
    await applyFixes(recheck, { cwd: directory, yes: false, terminal: true, applyCommand });
    expect(clack.confirm).toHaveBeenLastCalledWith({
      message: 'Add 3 files?',
      initialValue: false,
    });
    expect(existsSync(file)).toBe(false);
  });

  it('writes the folders that start ticked with --apply, without the pickers', async () => {
    const { directory, written, recheck } = filesToPick();
    await applyFixes(recheck, {
      cwd: directory,
      yes: false,
      terminal: false,
      apply: new Set(['files.add']),
      applyCommand,
    });
    expect(written()).toEqual(['src/a.scss', 'src/b.scss']);
    expect(clack.multiselect).not.toHaveBeenCalled();
  });
});
