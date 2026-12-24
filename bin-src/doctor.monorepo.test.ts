import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import * as clack from '@clack/prompts';
import { describe, expect, it, vi } from 'vitest';

import { commit, inTerminal, root, writePackage } from './__fixtures__/doctorRepository';
import { main } from './doctor';

vi.mock('@clack/prompts', async (importOriginal) => {
  const original = await importOriginal<typeof import('@clack/prompts')>();
  return { ...original, note: vi.fn(original.note), confirm: vi.fn(original.confirm) };
});

// The registry, as doctor's update check reads it: releases a year old, past any release-age gate.
vi.mock('../node-src/lib/checkForUpdates', async (importOriginal) => {
  const original = await importOriginal<typeof import('../node-src/lib/checkForUpdates')>();
  const old = '2025-01-01T00:00:00.000Z';
  const published = { '16.9.9': old, '16.9.12': old, '16.14.0': old, '18.0.1': old };
  return { ...original, fetchReleases: async () => ({ latest: '18.0.1', published }) };
});

describe('doctor at a monorepo root', () => {
  it.each([[['--ci']], [['--yes']], [['--fix', '--yes']]])(
    'requires --project with %j, even in a terminal',
    async (flags) => {
      writePackage('ui', true);
      writePackage('web', true);
      commit();
      process.chdir(root);
      vi.stubEnv('CI', '');

      await expect(inTerminal(() => main(flags))).rejects.toMatchObject({
        exitCode: 2,
        message: 'Found 2 projects with Chromatic set up. Pass --project <directory> to check one.',
      });
    }
  );

  it('asks no question with --debug, even in a terminal where it would offer to build Storybook', async () => {
    writePackage('ui', false);
    const ui = path.join(root, 'packages', 'ui');
    writeFileSync(path.join(ui, 'chromatic.config.json'), '{"onlyChanged":true}\n');
    // A Storybook doctor could build, so only --debug stops the question.
    const storybook = path.join(ui, 'node_modules', 'storybook');
    mkdirSync(storybook, { recursive: true });
    writeFileSync(
      path.join(storybook, 'package.json'),
      JSON.stringify({ name: 'storybook', version: '9.1.0', bin: { storybook: './index.cjs' } })
    );
    commit();
    process.chdir(root);
    vi.stubEnv('CI', '');
    vi.mocked(clack.confirm).mockClear();

    await inTerminal(() => main(['--project', 'packages/ui', '--debug', '--skip-update-check']));
    expect(clack.confirm).not.toHaveBeenCalled();
  });

  // --apply previews the fix it names on its own path, so it needs the same check. --yes asks no
  // question, but someone is still at the terminal, so the diff shows.
  it.each([
    [['--ci', '--fix', '--yes'], false],
    [['--ci', '--apply', 'onlyChanged.setBoolean'], false],
    [['--fix', '--yes'], true],
  ])(
    'shows fixes as a diff in a terminal with %j: %s, and by file name only with --ci',
    async (flags, diff) => {
      writePackage('ui', false);
      const ui = path.join(root, 'packages', 'ui');
      writeFileSync(
        path.join(ui, 'package.json'),
        JSON.stringify({
          name: 'ui',
          scripts: { 'build-storybook': 'storybook build' },
          devDependencies: { chromatic: '^18.0.0' },
        })
      );
      // One line, so a diff would show the neighbouring value with the line it changes.
      writeFileSync(
        path.join(ui, 'chromatic.config.json'),
        '{"onlyChanged":"true,","storybookLogFile":"neighbour1234.log"}'
      );
      commit();
      process.chdir(root);
      vi.stubEnv('CI', '');
      const written: string[] = [];
      const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
        written.push(String(chunk));
        return true;
      });

      try {
        await inTerminal(() => main(['--project', 'packages/ui', ...flags]));
      } finally {
        write.mockRestore();
      }
      const output = written.join('');
      expect(output).toContain('Applied: ');
      // The preview box names the file on a line of its own, with the diff below it or nothing.
      expect(stripVTControlCharacters(output)).toMatch(/^\S {2}chromatic\.config\.json +\S$/m);
      expect(output.includes('neighbour1234')).toBe(diff);
    }
  );

  it("hides the token in the checked project's .env wherever a fix's diff shows it", async () => {
    writePackage('ui', false);
    const ui = path.join(root, 'packages', 'ui');
    writeFileSync(
      path.join(ui, 'package.json'),
      JSON.stringify({
        name: 'ui',
        scripts: { 'build-storybook': 'storybook build' },
        devDependencies: { chromatic: '^18.0.0' },
      })
    );
    // Not chpt_ and not after a token flag, so only the token's own value can hide it.
    writeFileSync(path.join(ui, '.env'), 'CHROMATIC_PROJECT_TOKEN=legacytoken5678\n');
    writeFileSync(
      path.join(ui, 'chromatic.config.json'),
      '{"onlyChanged":"true,","storybookLogFile":"legacytoken5678.log"}'
    );
    commit();
    process.chdir(root);
    vi.stubEnv('CI', '');
    // A token in the shell wins over .env.
    vi.stubEnv('CHROMATIC_PROJECT_TOKEN', undefined);
    const written: string[] = [];
    const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      written.push(String(chunk));
      return true;
    });

    try {
      await inTerminal(() => main(['--project', 'packages/ui', '--fix', '--yes']));
    } finally {
      write.mockRestore();
    }
    const output = written.join('');
    expect(output).toContain('Applied: ');
    expect(output).toContain('…5678.log');
    expect(output).not.toContain('legacytoken5678');
  });

  it('checks a set-up package even when no package has a Storybook or test config', async () => {
    mkdirSync(path.join(root, 'packages', 'lib'), { recursive: true });
    writeFileSync(path.join(root, 'packages', 'lib', 'package.json'), '{ "name": "lib" }');
    writeFileSync(path.join(root, 'packages', 'lib', 'chromatic.config.json'), '{}\n');
    commit();
    process.chdir(root);

    await expect(main([])).rejects.toMatchObject({ message: 'Some checks failed' });
  });
});
