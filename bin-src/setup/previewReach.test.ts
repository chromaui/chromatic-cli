import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { matchesFile } from '../../node-src/lib/utilities';
import { notOfferedFailure } from './apply';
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

function commit(message: string, daysAgo: number) {
  const date = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
  const environment = { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  const run = (args: string[]) => execFileSync('git', args, { cwd: root, env: environment });
  run(['add', '-A']);
  run(['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', message]);
}

function inputFor(cwd: string, statsDirectory?: string) {
  return {
    cwd,
    gitRoot: cwd,
    options: { storybookBuildDir: statsDirectory },
    sources: {},
    storybookConfigDirectory: path.join(cwd, '.storybook'),
  } as DoctorInput;
}

// A preview that imports a barrel (src/index.ts), a theme that also imports one of the barrel's
// files, and a package. A story imports a file the preview reaches too.
const graph: Record<string, string[]> = {
  './.storybook/preview.ts': ['./src/index.ts', './src/theme.ts', './node_modules/pkg/index.js'],
  './src/index.ts': ['./src/a.ts', './src/b.ts', './src/c.ts', './src/d.ts', './src/e.ts'],
  './src/theme.ts': ['./src/a.ts'],
  './src/Button.stories.tsx': ['./src/a.ts'],
};

// A git repository with a Storybook in `base` whose stats file has this import graph, not yet
// committed.
function writeProject(imports: Record<string, string[]>, base = '.') {
  root = mkdtempSync(path.join(tmpdir(), 'chromatic-reach-'));
  execFileSync('git', ['init', '-q'], { cwd: root });
  write('.gitignore', 'node_modules\nstorybook-static\n');
  write('node_modules/storybook/package.json', '{ "name": "storybook", "version": "9.1.0" }');
  write(path.join(base, '.storybook/main.ts'), 'export default {};\n');
  const files = new Set(Object.entries(imports).flatMap(([file, deps]) => [file, ...deps]));
  for (const file of files) write(path.join(base, file), `// ${file}\n`);
  const importers = (file: string) =>
    Object.keys(imports).filter((parent) => imports[parent].includes(file));
  const entries: Record<string, string> = {
    './.storybook/preview.ts': './storybook-config-entry.js',
    './src/Button.stories.tsx': './storybook-stories.js',
  };
  const modules = [...files].map((file, id) => ({
    id,
    name: path.join(root ?? '', base, file),
    reasons: [entries[file], ...importers(file).map((p) => path.join(root ?? '', base, p))]
      .filter(Boolean)
      .map((moduleName) => ({ moduleName })),
  }));
  write(path.join(base, 'storybook-static/preview-stats.json'), JSON.stringify({ modules }));
}

describe('previewReachChecks', () => {
  it('reports what preview reaches, by import, and how often it changed', async () => {
    writeProject(graph);
    commit('Add everything', 200);
    write('src/b.ts', '// changed\n');
    commit('Change a file behind the barrel', 5);
    write('src/b.ts', '// changed again\n');
    commit('Change it again', 3);
    write('src/theme.ts', '// changed\n');
    commit('Change the theme', 2);
    write('src/Button.stories.tsx', '// changed\n');
    commit('Change only a story', 1);

    const [check, ...others] = await previewReachChecks(inputFor(root ?? ''));

    expect(others).toEqual([]);
    expect(check).toMatchObject({
      status: 'warn',
      title: '.storybook/preview.ts reaches 7 project files and 1 package file',
    });
    expect(check.fix).toBeUndefined();
    expect(check.detail).toContain(
      `3 commits in the last 90 days changed one of the project files. (Packages change through the lockfile, so they aren't counted.)
Changed most often:
- src/b.ts: 2 commits
- src/theme.ts: 1 commit
Imports`
    );
    // src/a.ts is also reached through the theme, so removing the barrel keeps it.
    expect(check.detail).toContain(
      '- src/index.ts: 6 project and 0 package files (only through it: 5 and 0); imports 5 files itself, like a barrel'
    );
    expect(check.detail).toContain('- node_modules/pkg/index.js: 0 project and 1 package file');

    // An untraced file recaptures nothing, so neither it nor the commits that changed only it count.
    const [untraced] = await previewReachChecks({
      ...inputFor(root ?? ''),
      options: { untraced: ['src/b.ts'] },
    });
    expect(untraced.title).toBe('.storybook/preview.ts reaches 6 project files and 1 package file');
    expect(untraced.detail).toContain('1 commit in the last 90 days');
  });

  // Run from the package, every list shows the path trace takes, from the repository root, and the
  // hint names the package, since trace's project root defaults to the repository root.
  it('shows repository-root paths and the base folder in a package of a monorepo', async () => {
    const ui = 'packages/ui';
    writeProject(graph, ui);
    commit('Add everything', 200);
    write(`${ui}/src/b.ts`, '// changed\n');
    commit('Change a file behind the barrel', 5);

    const cwd = path.join(root ?? '', ui);
    const input = { ...inputFor(cwd), gitRoot: root };
    const [check] = await previewReachChecks({ ...input, options: { storybookBaseDir: ui } });

    expect(check.title).toBe(
      `${ui}/.storybook/preview.ts reaches 7 project files and 1 package file`
    );
    expect(check.detail).toContain(`Changed most often:\n- ${ui}/src/b.ts: 1 commit\n`);
    expect(check.detail).toContain(
      `- ${ui}/src/index.ts: 6 project and 0 package files (only through it: 5 and 0); imports 5 files itself, like a barrel`
    );
    expect(check.detail).toContain(
      `run chromatic trace -s storybook-static/preview-stats.json -b ${ui} <file>.`
    );

    // Without storybookBaseDir, the project root is the folder doctor checks from, which still
    // isn't the repository root.
    const previous = process.cwd();
    process.chdir(cwd);
    try {
      const [fromFolder] = await previewReachChecks(input);
      expect(fromFolder).toEqual(check);
    } finally {
      process.chdir(previous);
    }
  });

  // Doctor's own build sits in the temporary folder, whose path may have characters a shell reads.
  // POSIX only: these folder names aren't valid on Windows, and the check pastes into sh.
  it.skipIf(process.platform === 'win32')(
    'quotes the trace hint so sh reads the path as written',
    async () => {
      writeProject(graph);
      commit('Add everything', 1);
      // Doctor runs from the project, which is the project root without storybookBaseDir.
      const previous = process.cwd();
      process.chdir(root ?? '');
      try {
        for (const name of [`chromatic doctor $HOME;'it's' "q" `, String.raw`chromatic\doctor-`]) {
          const built = mkdtempSync(path.join(tmpdir(), name));
          try {
            const statsFile = path.join(built, 'preview-stats.json');
            copyFileSync(
              path.join(root ?? '', 'storybook-static', 'preview-stats.json'),
              statsFile
            );
            const [fromBuild] = await previewReachChecks(inputFor(root ?? ''), statsFile);
            const pasted = /trace -s (.*) <file>\.$/m.exec(fromBuild.detail ?? '')?.[1] ?? '';
            expect(execFileSync('sh', ['-c', `printf %s ${pasted}`], { encoding: 'utf8' })).toBe(
              statsFile
            );
          } finally {
            rmSync(built, { recursive: true, force: true });
          }
        }
      } finally {
        process.chdir(previous);
      }
    }
  );

  it("counts a file preview imports directly as no other import's alone", async () => {
    writeProject({
      './.storybook/preview.ts': ['./src/a.ts', './src/index.ts'],
      './src/index.ts': ['./src/a.ts', './src/b.ts', './src/c.ts', './src/d.ts'],
      './src/Button.stories.tsx': ['./src/a.ts'],
    });
    commit('Add everything', 200);

    const [check] = await previewReachChecks(inputFor(root ?? ''));

    // Four imports, one short of a barrel, so the line ends there.
    expect(check.detail).toContain(
      '- src/index.ts: 5 project and 0 package files (only through it: 4 and 0)\n'
    );
    expect(check.detail).toContain(
      '- src/a.ts: 1 project and 0 package files (only through it: 0 and 0)'
    );
  });

  it('counts the commits on a repository whose recent log is larger than a megabyte', async () => {
    writeProject({
      './.storybook/preview.ts': ['./src/a.ts'],
      './src/Button.stories.tsx': ['./src/a.ts'],
    });
    commit('Add everything', 200);
    const directory = root ?? '';
    const git = (args: string[], input?: string) =>
      execFileSync('git', args, { cwd: directory, encoding: 'utf8', input, maxBuffer: 1e8 }).trim();
    const [branch, head] = [git(['symbolic-ref', 'HEAD']), git(['rev-parse', 'HEAD'])];
    // 1,500 recent commits of 20 long paths each, then one that changes a file preview reaches.
    const when = `${Math.floor(Date.now() / 1000) - 86_400} +0000`;
    const files = (index: number) =>
      Array.from(
        { length: 20 },
        (_, file) =>
          `M 100644 inline packages/generated/commit-${index}/file-${file}.ts\ndata 1\nx\n`
      ).join('');
    const commits = Array.from({ length: 1501 }, (_, index) =>
      [
        `commit ${branch}`,
        `committer a <a@b> ${when}`,
        'data 0',
        index === 0 ? `from ${head}` : '',
        index === 1500 ? 'M 100644 inline src/a.ts\ndata 1\ny\n' : files(index),
      ].join('\n')
    );
    git(['fast-import', '--quiet'], commits.join('\n'));
    expect(git(['log', '--since=90.days', '--name-only']).length).toBeGreaterThan(1024 * 1024);

    const [check] = await previewReachChecks(inputFor(directory));

    expect(check.detail).toContain(
      '1 commit in the last 90 days changed one of the project files.'
    );
  });

  it("says so, without passing, when a shallow clone can't tell how often they change", async () => {
    writeProject({
      './.storybook/preview.ts': ['./src/a.ts'],
      './src/Button.stories.tsx': ['./src/a.ts'],
    });
    commit('Add everything', 1);
    const directory = root ?? '';
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: directory, encoding: 'utf8' });
    writeFileSync(path.join(directory, '.git', 'shallow'), head);

    const [check] = await previewReachChecks(inputFor(directory));

    expect(check.status).toBe('info');
    expect(check.detail).toContain(
      "This clone is shallow, so doctor can't tell how often they change."
    );
  });

  it('names the git commands that ran out of time, and carries on', async () => {
    writeProject({
      './.storybook/preview.ts': ['./src/a.ts'],
      './src/Button.stories.tsx': ['./src/a.ts'],
    });
    commit('Add everything', 1);
    // A git that never answers `git log` or the listing of untracked files, so only the history and
    // the search for files outside the graph run out of time.
    const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    const bin = mkdtempSync(path.join(tmpdir(), 'reach-git-'));
    const script = `#!/bin/sh\nfor a; do case "$a" in log|--others) exec sleep 60 ;; esac; done\nexec '${realGit}' "$@"\n`;
    writeFileSync(path.join(bin, 'git'), script, { mode: 0o755 });
    vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH}`);
    const base = inputFor(root ?? '');
    const input = { ...base, options: { ...base.options, gitTimeout: 1000 } };

    try {
      const [check] = await previewReachChecks(input);

      expect(check.status).toBe('info');
      expect(check.detail).toContain(
        "Doctor couldn't read the git history to tell how often they change. Git command timed out after 1000ms: git -c core.quotePath=false log"
      );
      const paths = { gitRoot: input.cwd, projectRoot: input.cwd, buildDirectory: input.cwd };
      expect(await unseenFileChecks(input, paths, [])).toMatchObject([
        {
          status: 'info',
          title: "Couldn't list the files outside the module graph and staticDirs",
          detail: expect.stringContaining(
            'Git command timed out after 1000ms: git ls-files -z --cached --others'
          ),
        },
      ]);
    } finally {
      vi.unstubAllEnvs();
      rmSync(bin, { recursive: true, force: true });
    }
  });

  it('says how to make a stats file when there is none', async () => {
    root = mkdtempSync(path.join(tmpdir(), 'chromatic-reach-'));

    const checks = await previewReachChecks(inputFor(root, 'out'));

    expect(checks).toMatchObject([
      { status: 'info', title: 'No out/preview-stats.json to show what preview imports' },
    ]);
    expect(checks[0].detail).toMatch(/^Build Storybook into out/);
    // --apply externals.addUnseen says the same, since that fix needs the stats file too.
    const failure = notOfferedFailure(checks, ['externals.addUnseen'], '.', (id) => id);
    expect(failure).toMatchObject({ exitCode: 2 });
    expect(failure?.message).toBe(
      "Didn't apply any fixes: . doesn't offer externals.addUnseen. externals.addUnseen needs Storybook's stats file. Build Storybook into out with --stats-json, then run doctor again. It offers no fixes."
    );
    expect(notOfferedFailure(checks, ['nope.fix'], '.', (id) => id)?.message).not.toContain(
      'stats file'
    );

    // A file where Storybook would build can't hold a stats file, so building into it won't help.
    write('out', 'not a folder');
    const [inFile] = await previewReachChecks(inputFor(root, 'out'));
    expect(inFile.detail).toMatch(/^out is a file, so Storybook can't build into it/);

    // A folder where the stats file goes is read like the file, so it fails to read.
    rmSync(path.join(root, 'out'));
    mkdirSync(path.join(root, 'out', 'preview-stats.json'), { recursive: true });
    const [unreadable] = await previewReachChecks(inputFor(root, 'out'));
    expect(unreadable).toMatchObject({
      status: 'info',
      title: "Couldn't read out/preview-stats.json to show what preview imports",
    });
  });
});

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
