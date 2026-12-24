import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import * as clack from '@clack/prompts';
import { execa } from 'execa';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
