import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import * as clack from '@clack/prompts';
import { execa } from 'execa';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Check } from './checks';
import { applyFixes, doctorCommand } from './report';

vi.mock('execa', () => ({ execa: vi.fn() }));
vi.mock('@clack/prompts', async (importOriginal) => {
  const original = await importOriginal<typeof import('@clack/prompts')>();
  // A test cancels a prompt by answering any symbol.
  return {
    ...original,
    note: vi.fn(),
    confirm: vi.fn(),
    isCancel: (value: unknown) => typeof value === 'symbol',
  };
});

let root: string | undefined;

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = undefined;
});

describe('applyFixes', () => {
  it('applies fixes with --yes, but not one that asks how CI runs Chromatic', async () => {
    root = mkdtempSync(path.join(tmpdir(), 'chromatic-fixes-'));
    const plain = path.join(root, 'plain.json');
    const asked = path.join(root, 'asked.json');
    const checks: Check[] = [
      {
        group: 'Values',
        status: 'warn',
        title: 'Needs a question',
        fix: {
          summary: 'Change asked.json',
          edits: [{ file: asked, content: '{}\n' }],
          question: 'Does CI run Chromatic from packages/ui?',
        },
      },
      {
        group: 'Values',
        status: 'warn',
        title: 'Plain',
        fix: { summary: 'Change plain.json', edits: [{ file: plain, content: '{}\n' }] },
      },
    ];

    await applyFixes(async () => checks, { cwd: root, yes: true });

    expect(readFileSync(plain, 'utf8')).toBe('{}\n');
    expect(existsSync(asked)).toBe(false);
  });

  it('hides a quoted token on a .env line the fix replaces', async () => {
    root = mkdtempSync(path.join(tmpdir(), 'chromatic-fixes-'));
    const file = path.join(root, '.env');
    writeFileSync(file, 'CHROMATIC_PROJECT_TOKEN="chpt_quotedsecret1"\n');
    const content = 'CHROMATIC_PROJECT_TOKEN=chpt_newtoken99\n';
    const fix = {
      summary: 'Move the token',
      edits: [{ file, content }],
      secrets: ['chpt_newtoken99'],
    };

    await applyFixes(async () => [{ group: 'Values', status: 'warn', title: 'Token', fix }], {
      cwd: root,
      yes: true,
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

    await applyFixes(async () => checks, { cwd: root, yes: true });
    expect(execa).toHaveBeenCalledOnce();
    expect(execa).toHaveBeenCalledWith('npm', ['install'], expect.objectContaining({ cwd: root }));

    vi.mocked(execa).mockRejectedValueOnce(
      Object.assign(new Error('x'), { all: 'E404 chromatic' })
    );
    const after = await applyFixes(async () => checks, { cwd: root, yes: true });
    expect(after.at(-1)).toMatchObject({ status: 'fail', title: 'npm install failed' });
  });

  it('says how to install when cancelled after a fix that changed dependencies', async () => {
    root = mkdtempSync(path.join(tmpdir(), 'chromatic-install-'));
    const directory = root;
    const checks = ['a', 'b'].map((name) => ({
      group: 'Loading' as const,
      status: 'warn' as const,
      title: name,
      fix: {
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

    await expect(applyFixes(async () => checks, { cwd: root, yes: false })).rejects.toThrow(
      'Cancelled'
    );
    expect(execa).not.toHaveBeenCalled();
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
