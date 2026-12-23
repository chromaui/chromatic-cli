import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import * as clack from '@clack/prompts';
import { execa } from 'execa';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { notOfferedFailure, pendingIds, PICK_IN_TERMINAL, skippedFixesMessage } from './apply';
import type { Check } from './checks';
import { applyFixes, showEdits } from './report';
import { doctorCommand } from './rerunHint';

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
const installs = () => vi.mocked(execa).mock.calls.filter(([file]) => file !== 'git');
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

describe('applyFixes', () => {
  it('applies fixes with --yes, but not one that asks a question', async () => {
    root = mkdtempSync(path.join(tmpdir(), 'chromatic-fixes-'));
    const plain = path.join(root, 'plain.json');
    const asked = path.join(root, 'asked.json');
    const checks: Check[] = [
      {
        group: 'Values',
        status: 'warn',
        title: 'Needs a question',
        fix: {
          id: 'asked.change',
          summary: 'Change asked.json',
          edits: [{ file: asked, content: '{}\n' }],
          question: 'Does CI run Chromatic from packages/ui?',
        },
      },
      {
        group: 'Values',
        status: 'warn',
        title: 'Plain',
        fix: {
          id: 'plain.change',
          summary: 'Change plain.json',
          edits: [{ file: plain, content: '{}\n' }],
        },
      },
    ];

    const warn = vi.spyOn(clack.log, 'warn');

    await applyFixes(async () => checks, { cwd: root, yes: true, terminal: false, applyCommand });

    expect(readFileSync(plain, 'utf8')).toBe('{}\n');
    expect(existsSync(asked)).toBe(false);
    expect(stripVTControlCharacters(String(warn.mock.calls[0][0]))).toContain(
      'run npx chromatic doctor --apply asked.change'
    );

    rmSync(plain);
    await applyFixes(async () => checks, {
      cwd: root,
      yes: false,
      terminal: false,
      apply: new Set(['asked.change']),
      applyCommand,
    });

    // Naming a fix answers its question; without --yes, nothing else is applied.
    expect(readFileSync(asked, 'utf8')).toBe('{}\n');
    expect(existsSync(plain)).toBe(false);
  });

  it("asks about a plain fix in a terminal with the confirm's own default", async () => {
    root = mkdtempSync(path.join(tmpdir(), 'chromatic-fixes-'));
    const file = path.join(root, 'chromatic.config.json');
    const fix = { id: 'config.add', summary: 'Add a config', edits: [{ file, content: '{}\n' }] };
    vi.mocked(clack.confirm).mockResolvedValueOnce(true);

    await applyFixes(async () => [{ group: 'Values', status: 'warn', title: 'Config', fix }], {
      cwd: root,
      yes: false,
      terminal: true,
      applyCommand,
    });

    // Only the confirm after picked files starts on No.
    expect(clack.confirm).toHaveBeenLastCalledWith({ message: 'Apply this fix?' });
    expect(readFileSync(file, 'utf8')).toBe('{}\n');
  });

  it('hides a quoted token on a .env line the fix replaces', async () => {
    root = mkdtempSync(path.join(tmpdir(), 'chromatic-fixes-'));
    const file = path.join(root, '.env');
    writeFileSync(file, 'CHROMATIC_PROJECT_TOKEN="chpt_quotedsecret1"\n');
    const content = 'CHROMATIC_PROJECT_TOKEN=chpt_newtoken99\n';
    const fix = {
      id: 'token.move',
      summary: 'Move the token',
      edits: [{ file, content }],
      secrets: ['chpt_newtoken99'],
    };

    await applyFixes(async () => [{ group: 'Values', status: 'warn', title: 'Token', fix }], {
      cwd: root,
      yes: true,
      terminal: true,
      applyCommand,
    });

    const shown = vi
      .mocked(clack.note)
      .mock.calls.map(([text]) => String(text))
      .join('\n');
    expect(shown).toContain('…ret1');
    expect(shown).not.toContain('quotedsecret');
  });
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

describe('pendingIds', () => {
  it('counts a fix as in place only when a check names that exact ID', () => {
    const checks: Check[] = [
      {
        group: 'Values',
        status: 'pass',
        title: 'untraced packages/ui/src/*.css matches 2 files',
        // An old glob can be * itself, which is a value, not a pattern for other IDs.
        inPlace: ['buildScript.add', 'untraced.retarget:src/*.css', 'untraced.retarget:*'],
      },
    ];
    const info = vi.spyOn(clack.log, 'info').mockClear();
    expect(
      pendingIds(checks, [
        'buildScript.add',
        'untraced.retarget:src/*.css',
        'untraced.retarget:*',
        // Another glob of the same kind, which doctor can't confirm it retargeted.
        'untraced.retarget:lib/*.css',
      ])
    ).toEqual(['untraced.retarget:lib/*.css']);
    expect(info).toHaveBeenCalledWith(
      "Already in place, so there's nothing to apply: buildScript.add, untraced.retarget:src/*.css, untraced.retarget:*"
    );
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

describe('applyFixes installs', () => {
  it('once after the fixes that change dependencies, and fails a check when it fails', async () => {
    root = mkdtempSync(path.join(tmpdir(), 'chromatic-install-'));
    const directory = root;
    const fix = (name: string) => ({
      group: 'Loading' as const,
      status: 'warn' as const,
      title: name,
      fix: {
        id: `${name}.add`,
        summary: `Add ${name}`,
        install: true,
        edits: [{ file: path.join(directory, name), content: '' }],
      },
    });
    const checks = [fix('a'), fix('b')];
    // The lockfile says npm, whichever package manager runs the tests, even with TMPDIR inside
    // another project's checkout: its own repository makes this folder the root detection reads.
    writeFileSync(path.join(root, 'package-lock.json'), '{}');
    execFileSync('git', ['init', '-q'], { cwd: root });

    // The checks it returns come from after the install, not from before it.
    const installed: Check[] = [{ group: 'Loading', status: 'pass', title: 'Installed' }];
    const recheck = async () => (installs().length > 0 ? installed : checks);
    expect(
      await applyFixes(recheck, { cwd: root, yes: true, terminal: false, applyCommand })
    ).toEqual(installed);
    expect(installs()).toHaveLength(1);
    expect(execa).toHaveBeenCalledWith('npm', ['install'], expect.objectContaining({ cwd: root }));

    vi.mocked(execa).mockRejectedValueOnce(
      Object.assign(new Error('x'), { all: 'E404 chromatic' })
    );
    const after = await applyFixes(async () => checks, {
      cwd: root,
      yes: true,
      terminal: false,
      applyCommand,
    });
    expect(after.at(-1)).toMatchObject({ status: 'fail', title: 'npm install failed' });

    // A fix named with --apply installs too.
    vi.mocked(execa).mockClear();
    await applyFixes(async () => checks, {
      cwd: root,
      yes: false,
      terminal: false,
      apply: new Set(['b.add']),
      applyCommand,
    });
    expect(installs()).toHaveLength(1);
  });

  it('says how to install when cancelled after a fix that changed dependencies', async () => {
    root = mkdtempSync(path.join(tmpdir(), 'chromatic-install-'));
    const directory = root;
    const checks = ['a', 'b'].map((name) => ({
      group: 'Loading' as const,
      status: 'warn' as const,
      title: name,
      fix: {
        id: `add.${name}`,
        summary: `Add ${name}`,
        install: true,
        edits: [{ file: path.join(directory, name), content: '' }],
      },
    }));
    writeFileSync(path.join(root, 'package-lock.json'), '{}');
    execFileSync('git', ['init', '-q'], { cwd: root });
    vi.mocked(execa).mockClear();
    vi.mocked(clack.confirm)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(Symbol('cancel') as never);
    const warn = vi.spyOn(clack.log, 'warn');

    await expect(
      applyFixes(async () => checks, { cwd: root, yes: false, terminal: true, applyCommand })
    ).rejects.toThrow('Cancelled');
    expect(installs()).toEqual([]);
    const where = path.relative(process.cwd(), root);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(`Run npm install in ${where} to install them.`)
    );
  });
});

describe('doctorCommand', () => {
  it('repeats the arguments doctor ran with, without its own flags or a token', () => {
    expect(
      doctorCommand(
        ['--config-file', 'my config.json', '-t', 'chpt_secret', '--only-changed=release/*', '-y'],
        ['--fix']
      )
    ).toBe("npx chromatic doctor --config-file 'my config.json' '--only-changed=release/*' --fix");
    expect(
      doctorCommand(['--project-token=chpt_secret', '--fix', '-c', "it's.json"], ['--fix'])
    ).toBe(String.raw`npx chromatic doctor -c 'it'\''s.json' --fix`);
  });

  it('replaces the flags it adds, with their values', () => {
    expect(
      doctorCommand(
        ['--project', 'ui', '--apply', 'a.fix', '--apply=b.fix', '-c', 'x.json', '--yes'],
        ['--project', '.', '--apply', 'c.fix']
      )
    ).toBe('npx chromatic doctor -c x.json --project . --apply c.fix');
  });

  it('leaves out a token in every form the parser takes', () => {
    for (const argv of [
      ['--projectToken', 'chpt_secret'],
      ['--projectToken=chpt_secret'],
      ['-yt', 'chpt_secret'],
      ['-tchpt_secret'],
      ['-tchpt_secrett'],
      ['-y'],
    ]) {
      expect(doctorCommand([...argv, '--project', 'ui'], ['--fix'])).toBe(
        'npx chromatic doctor --project ui --fix'
      );
    }
    expect(doctorCommand(['-yc', 'a.json'], ['--fix'])).toBe(
      'npx chromatic doctor -c a.json --fix'
    );
    // A value attached with = is the option's, not more flags.
    expect(doctorCommand(['-c=my.json', '-c=test.json', '-t=chpt_secret'], ['--fix'])).toBe(
      'npx chromatic doctor -c=my.json -c=test.json --fix'
    );
  });
});

describe('showEdits', () => {
  it('names the files without a diff unless someone can answer, so no value reaches a log', () => {
    root = mkdtempSync(path.join(tmpdir(), 'chromatic-edits-'));
    const file = path.join(root, 'package.json');
    // A spelling the masking misses: a line continuation between the flag and the token.
    writeFileSync(
      file,
      JSON.stringify({ scripts: { a: 'chromatic --project-token \\\n spelled1234' } })
    );

    showEdits('Add chromatic', [{ file, content: '{"scripts":{}}\n' }], root, []);

    const preview = stripVTControlCharacters(vi.mocked(clack.note).mock.calls.at(-1)?.[0] ?? '');
    expect(preview).toBe('package.json');
    expect(vi.mocked(clack.note).mock.calls.at(-1)?.[1]).toBe('Add chromatic');
  });

  it('masks project tokens in package scripts', () => {
    root = mkdtempSync(path.join(tmpdir(), 'chromatic-edits-'));
    const file = path.join(root, 'package.json');
    const scripts = {
      a: 'chromatic --project-token=legacy0token9876',
      b: 'chromatic -t chpt_a1b2c3d4e5f6',
      c: 'chromatic --project-token "legacy1double5432"',
      d: "chromatic --project-token='legacy2single7654'",
      e: 'chromatic -t=legacy3short1357',
      f: 'chromatic --projectToken=legacy4camel2468',
      g: 'chromatic --projectToken legacy5spaced8642',
      h: 'chromatic -yt legacy6grouped9753',
      i: 'chromatic -tlegacy7attached1593',
      j: 'chromatic -ytlegacy8attached7531',
      k: "chromatic '--projectToken' 'legacy9quoted1111'",
      l: 'chromatic --PROJECTTOKEN=legacy9upper2222',
      m: 'chromatic --Project-TOKEN legacy9mixed3333',
      n: "chromatic '-t' 'legacy9short4444'",
    };
    writeFileSync(file, JSON.stringify({ scripts }));

    showEdits(
      'Add chromatic',
      [{ file, content: JSON.stringify({ scripts, devDependencies: {} }) }],
      root,
      [],
      true
    );

    const preview = vi.mocked(clack.note).mock.calls[0][0];
    expect(preview).not.toContain('legacy0token9876');
    expect(preview).not.toContain('chpt_a1b2c3d4e5f6');
    expect(preview).toContain('--project-token=…9876');
    expect(preview).toContain('-t …e5f6');
    expect(preview).not.toContain('legacy1double5432');
    expect(preview).not.toContain('legacy2single7654');
    expect(preview).toContain(String.raw`--project-token \"…5432\"`);
    expect(preview).toContain("--project-token='…7654'");
    expect(preview).not.toContain('legacy3short1357');
    expect(preview).toContain('-t=…1357');
    expect(preview).toContain('--projectToken=…2468');
    expect(preview).toContain('--projectToken …8642');
    expect(preview).toContain('-yt …9753');
    expect(preview).toContain('-t…1593');
    expect(preview).toContain('-yt…7531');
    expect(preview).not.toMatch(/legacy\d/);
    for (const end of ['1111', '2222', '3333', '4444']) expect(preview).toContain(`…${end}`);
  });

  // --config-file can give a JSON config any name.
  it.each(['chromatic.config.json', '.chromaticrc'])(
    'masks project tokens that JSON spells with escapes in %s',
    (name) => {
      root = mkdtempSync(path.join(tmpdir(), 'chromatic-edits-'));
      const file = path.join(root, name);
      // The quote in the comment isn't the start of a string.
      writeFileSync(
        file,
        String.raw`{
  "projectId": /* 27" */ "\u0063hpt_EXAMPLE0000",
  "project\u0054oken": "legacySECRET1111"
}
`
      );

      showEdits(
        'Set projectId',
        [{ file, content: '{\n  "projectId": "Project:0123456789abcdef01234567"\n}\n' }],
        root,
        ['chpt_EXAMPLE0000'],
        true
      );

      const preview = stripVTControlCharacters(vi.mocked(clack.note).mock.calls.at(-1)?.[0] ?? '');
      expect(preview).toContain('-   "projectId": /* 27" */ "…0000",');
      expect(preview).toContain(String.raw`-   "project\u0054oken": "…1111"`);
      expect(preview).not.toMatch(/EXAMPLE|SECR|\\u0063/);
    }
  );

  it('masks the password in a URL, leaving its user and host', () => {
    root = mkdtempSync(path.join(tmpdir(), 'chromatic-edits-'));
    const config = path.join(root, 'chromatic.config.json');
    // A URL runs to the end of its shell word, spelled here as JSON: a quoted URL can hold spaces
    // and the other quote, a password an escaped quote or a quoted part, and a user ', " or @.
    const command = String.raw`HTTPS_PROXY=HTTP://fakeuser:fakepass0000@localhost:9 HTTP_PROXY=https://me:p@ss:w0rd@proxy.example.com:8080 NPM=http:\/\/esc:escaped1111@h A=\"http://o'neil:apostrophe1@h\" B='http://u:quote2\"tail@h' C=\"http://u:space3 tail@h\" D=http://first@last:atuser4@h E=http://u:literal5\\\"tail@h F=\"\"http://u:adjacent6\"tail@h\" G=http://u\"name:quoteuser7@h build P=http://localhost:4873`;
    const line = `"buildCommand":"${command}","registry":"http://localhost:4873/@scope/pkg","email":"a@b.example","url":"http://localhost:4873","outputDir":"a@b.example","schema":"https://u:spaced value10@h/s.json","numeric":"https://u:123 numeric13@h/s.json","atuser":"https://me@corp:spaced user15@h/s.json","quoted":"P=\\"http://u:quoted12@localhost:9\\" build --label owner@x.org","assignment":"env \\"P=http://u:quotedenv14@localhost:9\\" build --label owner@x.org","fragment":"http://localhost:4873#mail@x.org"`;
    writeFileSync(config, `{"onlyChanged":"true,",${line}} // http://u:comment9@h\n`);
    const environment = path.join(root, '.env');
    const proxy = 'HTTPS_PROXY=socks5://envuser:envpass2222@proxy:1080 # http://u:envquote8"tail@h';
    const spaced = '# HTTPS_PROXY=https://u:spaced env11@proxy:8080 me@x.org';
    // A password with whitespace stays on its line, so a URL with a port doesn't reach the next.
    const registry = 'REGISTRY=http://localhost:4873';
    const owner = 'OWNER=alice@example.com';
    writeFileSync(environment, `${proxy}\n${spaced}\n${registry}\n${owner}\n`);

    showEdits(
      'Fix',
      [
        { file: config, content: `{"onlyChanged":true,${line}} // http://u:comment9@h\n` },
        { file: environment, content: `${proxy},\n${spaced},\n${registry},\n${owner},\n` },
      ],
      root,
      [],
      true
    );

    const preview = stripVTControlCharacters(vi.mocked(clack.note).mock.calls.at(-1)?.[0] ?? '');
    expect(preview).not.toMatch(
      /fakepass|ss:w0rd|escaped|envpass|apostrophe1|quote2|space3|atuser4|literal5|adjacent6|quoteuser7|envquote8|comment9|spaced|quoted12|numeric13|quotedenv14|user15/
    );
    expect(preview).toContain('HTTPS_PROXY=HTTP://fakeuser:…@localhost:9 ');
    expect(preview).toContain('HTTP_PROXY=https://me:…@proxy.example.com:8080 ');
    // JSON's escapes are read, so the string shows decoded.
    expect(preview).toContain('NPM=http://esc:…@h A=');
    expect(preview).toContain('+ HTTPS_PROXY=socks5://envuser:…@proxy:1080 # http://u:…@h,');
    expect(preview).toContain('} // http://u:…@h');
    // Outside a shell command, a password can hold whitespace.
    expect(preview).toContain('"schema":"https://u:…@h/s.json"');
    expect(preview).toContain('"numeric":"https://u:…@h/s.json"');
    expect(preview).toContain('"atuser":"https://me@corp:…@h/s.json"');
    // A quoted URL ends at its closing quote, wherever the quote opened, so the text after it stays.
    expect(preview).toContain(
      String.raw`"quoted":"P=\"http://u:…@localhost:9\" build --label owner@x.org"`
    );
    expect(preview).toContain(
      String.raw`"assignment":"env \"P=http://u:…@localhost:9\" build --label owner@x.org"`
    );
    expect(preview).toContain('+ # HTTPS_PROXY=https://u:…@proxy:8080 me@x.org,');
    expect(preview).toContain('+ REGISTRY=http://localhost:4873,\n');
    expect(preview).toContain('+ OWNER=alice@example.com,');
    expect(preview).toContain(
      String.raw`A=\"http://o'neil:…@h\" B='http://u:…@h' C=\"http://u:…@h\" D=http://first@last:…@h E=http://u:…@h F=\"\"http://u:…@h\" G=http://u\"name:…@h build`
    );
    // Not a password: a port before the end of a string or a path with an @, then an @ in a later one.
    expect(preview).toContain(
      'P=http://localhost:4873","registry":"http://localhost:4873/@scope/pkg","email":"a@b.example","url":"http://localhost:4873","outputDir":"a@b.example"'
    );
    // Nor a fragment with an @ in it.
    expect(preview).toContain('"fragment":"http://localhost:4873#mail@x.org"');
  });

  it('shows an added line in place: its parent key, the line before it and the closing brace', () => {
    root = mkdtempSync(path.join(tmpdir(), 'chromatic-edits-'));
    const file = path.join(root, 'package.json');
    writeFileSync(
      file,
      '{\n  "scripts": {\n    "build": "vite build",\n    "test": "vitest"\n  }\n}\n'
    );
    const content =
      '{\n  "scripts": {\n    "build": "vite build",\n    "test": "vitest",\n    "chromatic": "chromatic"\n  }\n}\n';

    showEdits('Add a script', [{ file, content }], root, [], true);

    const preview = stripVTControlCharacters(vi.mocked(clack.note).mock.calls.at(-1)?.[0] ?? '');
    expect(preview).toBe(
      [
        'package.json',
        '    "scripts": {',
        '      ...',
        '      "test": ...,',
        '+     "chromatic": "chromatic"',
        '    }',
      ].join('\n')
    );
  });

  it('shows no line with a value as context, and a comma outside JSON as a change', () => {
    root = mkdtempSync(path.join(tmpdir(), 'chromatic-edits-'));
    const config = path.join(root, 'chromatic.config.jsonc');
    writeFileSync(
      config,
      '{\n  "buildCommand": "KEY=secret9876 build", "untraced": [\n    "a"\n  ]\n}\n'
    );
    const environment = path.join(root, '.env');
    writeFileSync(environment, 'CHROMATIC_PROJECT_TOKEN=abcd1234\n');
    // A neighbouring value shows as its key only.
    const sibling = path.join(root, 'chromatic.config.json');
    writeFileSync(
      sibling,
      '{\n  "buildCommand": "KEY=other5432 build",\n  "onlyChanged": "true"\n}\n'
    );

    showEdits(
      'Fix',
      [
        {
          file: config,
          content: '{\n  "buildCommand": "KEY=secret9876 build", "untraced": [\n    "b"\n  ]\n}\n',
        },
        { file: environment, content: 'CHROMATIC_PROJECT_TOKEN=abcd1234,\n' },
        {
          file: sibling,
          content: '{\n  "buildCommand": "KEY=other5432 build",\n  "onlyChanged": true\n}\n',
        },
      ],
      root,
      [],
      true
    );

    const preview = stripVTControlCharacters(vi.mocked(clack.note).mock.calls.at(-1)?.[0] ?? '');
    expect(preview).not.toContain('secret9876');
    expect(preview).not.toContain('other5432');
    expect(preview).toContain('  "buildCommand": ...,');
    expect(preview).toContain('- CHROMATIC_PROJECT_TOKEN=');
    expect(preview).toContain('+ CHROMATIC_PROJECT_TOKEN=');
  });
});
