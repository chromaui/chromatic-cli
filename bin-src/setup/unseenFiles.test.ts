import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { matchesFile } from '../../node-src/lib/utilities';
import { inputFor } from './__fixtures__/doctorInput';
import type { Check, FilePick, Fix } from './checks';
import type { DoctorInput } from './doctorInput';
import { previewReachChecks } from './previewReach';
import { unseenFileChecks } from './unseenFiles';

let root: string | undefined;

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = undefined;
});

function write(file: string, content: string) {
  mkdirSync(path.dirname(path.join(root ?? '', file)), { recursive: true });
  writeFileSync(path.join(root ?? '', file), content);
}

// The folders the unseen-file check's picker starts with ticked.
const tickedFolders = ([check]: Check[]) =>
  (check.fix?.pick as FilePick).folders.filter((f) => f.ticked).map((f) => f.folder);

const unseenCheck = (input: DoctorInput) =>
  previewReachChecks(input).then((checks) =>
    checks.find((check) => check.title.includes('staticDirs'))
  );

describe('files TurboSnap cannot see', () => {
  it('lists project stylesheets and assets outside the graph and staticDirs, from the repository root', async () => {
    root = mkdtempSync(path.join(tmpdir(), 'chromatic-unseen-'));
    execFileSync('git', ['init', '-q'], { cwd: root });
    write('.gitignore', 'node_modules\nstorybook-static\n');
    const ui = 'packages/ui';
    write('node_modules/storybook/package.json', '{ "name": "storybook", "version": "9.1.0" }');
    write(`${ui}/.storybook/main.js`, "module.exports = { staticDirs: ['../public'] };\n");
    // The preview imports a stylesheet; a story imports a component, which imports an icon.
    const imports: Record<string, string[]> = {
      '.storybook/preview.ts': ['src/styles.scss'],
      'src/Button.stories.tsx': ['src/Button.tsx'],
      'src/Button.tsx': ['src/icon.svg'],
    };
    const inGraph = [
      ...new Set(Object.entries(imports).flatMap(([file, deps]) => [file, ...deps])),
    ];
    const others = [
      // Seen: in a static dir, named by externals or untraced, not an asset, or in another package.
      `${ui}/public/logo.png`,
      `${ui}/src/legacy.css`,
      `${ui}/src/generated.css`,
      `${ui}/src/Button.test.ts`,
      'packages/other/src/other.css',
      // Unseen: a Sass partial, fonts in every extension and case, and a stylesheet whose name has
      // glob characters.
      `${ui}/src/_partial.scss`,
      `${ui}/src/assets/hero.woff2`,
      `${ui}/src/assets/hero.WOFF`,
      `${ui}/src/assets/hero.ttf`,
      `${ui}/src/assets/hero.otf`,
      `${ui}/src/assets/hero.eot`,
      `${ui}/src/[theme].scss`,
      // A partial in a folder below the graph's stylesheet, a stylesheet in the config folder, and
      // test screenshots and docs, which no build reads.
      `${ui}/src/styles/base/_reset.scss`,
      `${ui}/.storybook/fonts.css`,
      `${ui}/tests/__screenshots__/a.png`,
      `${ui}/tests/__screenshots__/b.png`,
      `${ui}/docs/diagram.png`,
    ];
    for (const file of [...inGraph.map((f) => `${ui}/${f}`), ...others]) write(file, '');
    const entries: Record<string, string> = {
      '.storybook/preview.ts': './storybook-config-entry.js',
      'src/Button.stories.tsx': './storybook-stories.js',
    };
    const modules = inGraph.map((file, id) => ({
      id,
      name: path.join(root ?? '', ui, file),
      reasons: [
        entries[file],
        ...Object.keys(imports)
          .filter((parent) => imports[parent].includes(file))
          .map((parent) => path.join(root ?? '', ui, parent)),
      ]
        .filter(Boolean)
        .map((moduleName) => ({ moduleName })),
    }));
    write(`${ui}/storybook-static/preview-stats.json`, JSON.stringify({ modules }));
    const cwd = path.join(root, ui);
    const input = {
      ...inputFor(cwd, 'storybook-static'),
      gitRoot: root,
      options: {
        storybookBuildDir: 'storybook-static',
        storybookBaseDir: ui,
        onlyChanged: true,
        externals: [`${ui}/src/legacy.css`],
        untraced: [`${ui}/src/generated.css`],
      },
      // The fix adds to the config's own externals and keeps them.
      configJson: { externals: [`${ui}/src/legacy.css`] },
      // Uploads a prebuilt Storybook, so a build never runs this script or reads its static dir.
      packageJson: { scripts: { 'build-storybook': 'storybook build -s src' } },
      configEditable: true,
      configKeys: new Set<string>(),
      flagKeys: new Set<string>(),
      sources: {},
    } as DoctorInput;

    const unseen = await unseenCheck(input);

    expect(unseen).toMatchObject({
      status: 'info',
      title: '12 stylesheets, images and fonts outside the module graph and staticDirs',
      fix: { question: 'Does Storybook read these files when it builds?' },
    });
    expect(unseen?.detail).toContain(`- ${ui}/.storybook/fonts.css\n- ${ui}/docs/diagram.png`);
    // With only the chromatic script's -d, CI builds with the script first, so its static dir counts.
    await expect(
      unseenCheck({ ...input, sources: { storybookBuildDir: 'packageScript' } })
    ).resolves.toMatchObject({ detail: expect.not.stringContaining(`${ui}/src/_partial.scss`) });
    // Folders the build reads from start ticked: ones holding a module, the config folder, and a
    // stylesheet's folder below a stylesheet in the graph. Screenshots, docs and a folder of fonts
    // don't.
    const fix = unseen?.fix as Fix;
    const pick = fix.pick as FilePick;
    expect(pick.folders.map(({ folder, files, ticked }) => [folder, files.length, ticked])).toEqual(
      [
        [`${ui}/.storybook`, 1, true],
        [`${ui}/docs`, 1, false],
        [`${ui}/src`, 2, true],
        [`${ui}/src/assets`, 5, false],
        [`${ui}/src/styles/base`, 1, true],
        [`${ui}/tests/__screenshots__`, 2, false],
      ]
    );
    // The fix's own edit, which --apply writes, has only the ticked folders' files: one glob per
    // file, from the repository root, as TurboSnap matches externals.
    const externalsOf = (picked?: Fix) => JSON.parse(picked?.edits[0].content ?? '{}').externals;
    expect(fix.edits[0].file).toBe(path.join(cwd, 'chromatic.config.json'));
    const externals = externalsOf(fix);
    expect(externals).toEqual([
      'packages/ui/src/legacy.css',
      'packages/ui/.storybook/fonts.css',
      String.raw`packages/ui/src/\[theme\].scss`,
      'packages/ui/src/_partial.scss',
      'packages/ui/src/styles/base/_reset.scss',
    ]);
    // Glob characters in a name are escaped, so the glob matches that file and no other.
    expect(matchesFile(externals[2], `${ui}/src/[theme].scss`)).toBe(true);
    expect(matchesFile(externals[2], `${ui}/src/t.scss`)).toBe(false);
    // What the user picks is added after the config's own, and nothing else.
    expect(externalsOf(pick.fixFor([`${ui}/docs/diagram.png`]))).toEqual([
      'packages/ui/src/legacy.css',
      'packages/ui/docs/diagram.png',
    ]);

    // With no stylesheet or preview in the graph, src starts ticked only for holding a module, and
    // .storybook only for being the config folder; the partial's folder below src doesn't.
    expect(
      tickedFolders(
        await unseenFileChecks(
          input,
          { gitRoot: root, projectRoot: cwd, buildDirectory: path.join(cwd, 'storybook-static') },
          ['./src/Button.stories.tsx', './src/Button.tsx']
        )
      )
    ).toEqual([`${ui}/.storybook`, `${ui}/src`]);
  });

  it('passes, with the externals fix in place, once globs cover every such file', async () => {
    root = mkdtempSync(path.join(tmpdir(), 'chromatic-unseen-'));
    execFileSync('git', ['init', '-q'], { cwd: root });
    const unseen = (input: DoctorInput) =>
      unseenFileChecks(
        input,
        {
          gitRoot: root ?? '',
          projectRoot: root ?? '',
          buildDirectory: path.join(root ?? '', 'out'),
        },
        []
      );
    const covering = (externals: string[]) =>
      ({ ...inputFor(root ?? ''), options: { externals } }) as DoctorInput;

    // No stylesheet, image or font at all: nothing to report, and no fix is in place.
    write('src/a.ts', '');
    expect(await unseen(covering([]))).toEqual([]);

    // Once externals covers them all, as after --apply externals.addUnseen, naming it again is fine.
    write('src/a.css', '');
    write('src/b.png', '');
    expect(await unseen(covering(['src/**']))).toEqual([
      {
        group: 'Values',
        status: 'pass',
        title:
          'externals and untraced cover the 2 stylesheets, images and fonts outside the module graph and staticDirs',
        inPlace: ['externals.addUnseen'],
      },
    ]);
    // With one left out, it's listed again, not in place.
    const [left] = await unseen(covering(['src/a.css']));
    expect(left).toMatchObject({
      status: 'info',
      title: '1 stylesheet, image or font outside the module graph and staticDirs',
    });
    expect(left.inPlace).toBeUndefined();
  });

  it('lists the files with no externals fix while TurboSnap is off, since a build rejects it', async () => {
    root = mkdtempSync(path.join(tmpdir(), 'chromatic-unseen-'));
    execFileSync('git', ['init', '-q'], { cwd: root });
    write('src/a.css', '');
    const checkWith = (
      onlyChanged?: boolean | string,
      vitest?: boolean,
      chromaticScript?: string
    ) =>
      unseenFileChecks(
        {
          ...inputFor(root ?? ''),
          options: { onlyChanged, vitest },
          ...(chromaticScript && { packageJson: { scripts: { chromatic: chromaticScript } } }),
          configEditable: true,
          configKeys: new Set<string>(),
          flagKeys: new Set<string>(),
          sources: {},
        },
        {
          gitRoot: root ?? '',
          projectRoot: root ?? '',
          buildDirectory: path.join(root ?? '', 'out'),
        },
        []
      );

    const [on] = await checkWith(true);
    expect(on.fix?.id).toBe('externals.addUnseen');
    // A branch name turns TurboSnap on there, and a build accepts externals with it.
    const [branch] = await checkWith('main');
    expect(branch.fix?.id).toBe('externals.addUnseen');
    // Unset, TurboSnap is on by default, except for Vitest, which needs onlyChanged, and a
    // script that turns it off, since that build rejects externals.
    const [unset] = await checkWith();
    expect(unset.fix?.id).toBe('externals.addUnseen');
    expect(unset.detail).not.toContain('externals works only with TurboSnap');
    const [vitestUnset] = await checkWith(undefined, true);
    const [scriptOff] = await checkWith(undefined, false, 'chromatic --no-only-changed');
    const [chainedOff] = await checkWith(
      undefined,
      false,
      'chromatic --no-only-changed; echo done'
    );
    expect(chainedOff.fix).toBeUndefined();
    // An empty --no-only-changed= turns it off too; --no-only-changed=main only on that branch.
    const [emptyOff] = await checkWith(undefined, false, 'chromatic --no-only-changed= --zip');
    const [branchOff] = await checkWith(undefined, false, 'chromatic --no-only-changed=main');
    expect(emptyOff.fix).toBeUndefined();
    expect(branchOff.fix?.id).toBe('externals.addUnseen');
    const [off] = await checkWith(false);
    expect(off).toMatchObject({ status: 'info', title: on.title });
    expect([vitestUnset.fix, scriptOff.fix, off.fix]).toEqual([undefined, undefined, undefined]);
    expect(scriptOff.detail).toContain('externals works only with TurboSnap');
    expect(off.detail).toContain('externals works only with TurboSnap: set "onlyChanged": true');
  });
});
