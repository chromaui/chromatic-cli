import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import * as clack from '@clack/prompts';
import { describe, expect, it, vi } from 'vitest';

import { applyToUi, commit, root, uiConfig, writePackage } from './__fixtures__/doctorRepository';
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

describe('doctor --apply', () => {
  it('applies a fix that asks a question, without a terminal', async () => {
    writePackage('ui', true);
    writeFileSync(uiConfig(), '{ "storybookConfigDir": "packages/ui/.storybook" }\n');
    commit();
    process.chdir(root);

    const again = ['--project', 'packages/ui', '--apply', 'storybookConfigDir.rebase'];
    await main([...again, '--skip-update-check']);

    expect(JSON.parse(readFileSync(uiConfig(), 'utf8'))).toEqual({
      storybookConfigDir: '.storybook',
    });
    // Only the named fix: chromatic.addDependency is offered too, but needs --yes.
    expect(readFileSync(path.join(root, 'packages', 'ui', 'package.json'), 'utf8')).not.toContain(
      'devDependencies'
    );

    // Naming it again, once it's in place, applies nothing and doesn't fail.
    const info = vi.spyOn(clack.log, 'info');
    const step = vi.spyOn(clack.log, 'step').mockClear();
    const config = readFileSync(uiConfig(), 'utf8');
    await expect(main([...again, '--skip-update-check'])).resolves.toBeUndefined();
    expect(readFileSync(uiConfig(), 'utf8')).toBe(config);
    expect(info.mock.calls.map(([message]) => String(message))).toContainEqual(
      "Already in place, so there's nothing to apply: storybookConfigDir.rebase"
    );
    // With nothing left to apply, there's no Fixes section.
    expect(step.mock.calls.map(([message]) => String(message)).join('\n')).not.toContain('Fixes');
  });

  it('names the fixes the applied ones made available, with their commands', async () => {
    writePackage('ui', true);
    const uiPackage = path.join(root, 'packages', 'ui', 'package.json');
    writeFileSync(uiPackage, JSON.stringify({ name: 'ui' }));
    writeFileSync(uiConfig(), '{ "storybookConfigDir": "packages/ui/.storybook" }\n');
    commit();
    process.chdir(root);
    const info = vi.spyOn(clack.log, 'info');
    const again = ['--project', 'packages/ui', '--skip-update-check'];

    // The build script is offered only once doctor finds the Storybook, so this run can't add it.
    await expect(main([...again, '--apply', 'storybookConfigDir.rebase'])).rejects.toMatchObject({
      message: 'Some checks failed',
    });
    expect(readFileSync(uiPackage, 'utf8')).not.toContain('build-storybook');
    const printed = info.mock.calls.map(([message]) => stripVTControlCharacters(String(message)));
    expect(printed).toContainEqual(
      expect.stringContaining(
        'npx chromatic doctor --skip-update-check --project packages/ui --apply buildScript.add'
      )
    );
    expect(printed.join('\n')).not.toContain('--apply chromatic.addDependency');

    // The printed command still names the rebase, now in place, with the fix it made available.
    await main([...again, '--apply', 'storybookConfigDir.rebase', '--apply', 'buildScript.add']);
    expect(JSON.parse(readFileSync(uiPackage, 'utf8')).scripts).toEqual({
      'build-storybook': 'storybook build',
    });
    // A fix in place doesn't hide an ID the project doesn't know.
    await expect(
      main([...again, '--apply', 'storybookConfigDir.rebase', '--apply', 'nope.fix'])
    ).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringContaining("doesn't offer nope.fix"),
    });
  });

  it('treats a retarget as in place once every glob of its kind matches', async () => {
    writePackage('ui', true);
    const ui = path.join(root, 'packages', 'ui');
    for (const file of ['src/a.css', 'lib/b.css']) {
      mkdirSync(path.dirname(path.join(ui, file)), { recursive: true });
      writeFileSync(path.join(ui, file), '');
    }
    // Globs match from the repository root, so these match nothing until they name packages/ui.
    // They need TurboSnap on.
    const config = (json: object) => writeFileSync(uiConfig(), JSON.stringify(json));
    config({ onlyChanged: true, untraced: ['src/*.css'], externals: ['./lib/*.css'] });
    commit();
    process.chdir(root);
    vi.mocked(clack.note).mockClear();

    await applyToUi('untraced.retarget:src/*.css', 'externals.retarget:./lib/*.css');
    // Quoted, so a copied ID reaches doctor as it is instead of a shell expanding its glob.
    const report = vi
      .mocked(clack.note)
      .mock.calls.map(([text]) => stripVTControlCharacters(String(text)).replaceAll('\u00A0', ' '))
      .join('\n');
    expect(report).toContain("(fixable: 'untraced.retarget:src/*.css')");
    expect(JSON.parse(readFileSync(uiConfig(), 'utf8'))).toEqual({
      onlyChanged: true,
      untraced: ['packages/ui/src/*.css'],
      externals: ['packages/ui/lib/*.css'],
    });
    await expect(
      applyToUi('untraced.retarget:src/*.css', 'externals.retarget:./lib/*.css')
    ).resolves.toBeUndefined();

    // *.css is a shorter path of packages/ui/src/*.css, but doctor would have suggested **/*.css,
    // which matches in two folders, so that retarget isn't in place and nothing else applies.
    config({ onlyChanged: 'true,', untraced: ['packages/ui/src/*.css'] });
    commit();
    await expect(
      applyToUi('onlyChanged.setBoolean', 'untraced.retarget:*.css')
    ).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringContaining("doesn't offer untraced.retarget:*.css"),
    });
    expect(JSON.parse(readFileSync(uiConfig(), 'utf8')).onlyChanged).toBe('true,');

    // Once src/*.css matches files of its own, doctor wouldn't have retargeted it, so it isn't in
    // place either.
    mkdirSync(path.join(root, 'src'));
    writeFileSync(path.join(root, 'src', 'b.css'), '');
    commit();
    await expect(
      applyToUi('onlyChanged.setBoolean', 'untraced.retarget:src/*.css')
    ).rejects.toMatchObject({ exitCode: 2 });
    expect(JSON.parse(readFileSync(uiConfig(), 'utf8')).onlyChanged).toBe('true,');
    rmSync(path.join(root, 'src'), { recursive: true });

    // Another untraced glob that matches nothing makes the old one unknown again.
    config({ onlyChanged: true, untraced: ['packages/ui/src/*.css', 'lib/*.css'] });
    commit();
    await expect(applyToUi('untraced.retarget:src/*.css')).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringMatching(
        /doesn't offer untraced\.retarget:src\/\*\.css\. It offers .*'untraced\.retarget:lib\/\*\.css'/
      ),
    });
  });

  it("exits 2 and applies nothing when a named fix isn't offered", async () => {
    writePackage('ui', true);
    writeFileSync(
      path.join(root, 'packages', 'ui', 'package.json'),
      JSON.stringify({ name: 'ui' })
    );
    writeFileSync(uiConfig(), '{ "storybookConfigDir": "packages/ui/.storybook" }\n');
    commit();
    process.chdir(root);
    const config = readFileSync(uiConfig(), 'utf8');

    await expect(
      main([
        '--project',
        'packages/ui',
        '--apply',
        'storybookConfigDir.rebase',
        '--apply',
        'buildScript.add',
        '--skip-update-check',
      ])
    ).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringContaining(
        "doesn't offer buildScript.add yet. It offers chromatic.addDependency, storybookConfigDir.rebase. Some fixes appear only after another is applied. Apply storybookConfigDir.rebase first with npx chromatic doctor --skip-update-check --project packages/ui --apply storybookConfigDir.rebase, then run doctor again"
      ),
    });
    expect(readFileSync(uiConfig(), 'utf8')).toBe(config);
  });

  it('exits 2 and applies nothing when it names two choices of one fix', async () => {
    const packageJson = JSON.stringify({
      scripts: { 'build-storybook': 'storybook build' },
      devDependencies: { chromatic: '16.9.9' },
    });
    writeFileSync(path.join(root, 'package.json'), packageJson);
    mkdirSync(path.join(root, 'node_modules', 'chromatic'), { recursive: true });
    writeFileSync(
      path.join(root, 'node_modules', 'chromatic', 'package.json'),
      JSON.stringify({ name: 'chromatic', version: '16.9.9' })
    );
    mkdirSync(path.join(root, '.storybook'));
    writeFileSync(path.join(root, '.storybook', 'main.ts'), 'export default {}\n');
    writeFileSync(path.join(root, 'chromatic.config.json'), '{}\n');
    commit();
    process.chdir(root);

    await expect(
      main(['--apply', 'chromatic.update:minor', '--apply', 'chromatic.update:major'])
    ).rejects.toMatchObject({
      exitCode: 2,
      message:
        "Didn't apply any fixes: chromatic.update:minor and chromatic.update:major are different choices of one fix. Name only the one you want.",
    });
    expect(readFileSync(path.join(root, 'package.json'), 'utf8')).toBe(packageJson);
    expect(readFileSync(path.join(root, 'chromatic.config.json'), 'utf8')).toBe('{}\n');
  });

  it('exits 2 and applies nothing when an --apply names no fix', async () => {
    writePackage('ui', true);
    commit();
    process.chdir(root);

    for (const apply of [['--apply='], ['--apply', ''], ['--apply', ' '], ['--no-apply']]) {
      await expect(main(['--project', 'packages/ui', ...apply])).rejects.toMatchObject({
        exitCode: 2,
        message: expect.stringContaining('--apply needs the ID of a fix'),
      });
    }
    // A bare --apply at the end is missing its value, so doctor doesn't start.
    for (const apply of [['--apply'], ['--apply', 'chromatic.addDependency', '--apply']]) {
      await expect(main(['--project', 'packages/ui', ...apply])).rejects.toMatchObject({
        exitCode: 254,
        message: "option '--apply <id>' argument missing",
      });
    }
    expect(readFileSync(uiConfig(), 'utf8')).toBe('{}\n');
    // After --, it's an argument, not the flag.
    await expect(
      main(['--project', 'packages/ui', '--skip-update-check', '--', '--apply'])
    ).resolves.toBeUndefined();
  });
});
