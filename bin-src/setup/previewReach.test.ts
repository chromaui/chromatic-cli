import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { inputFor } from './__fixtures__/doctorInput';
import { notOfferedFailure } from './apply';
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
  }, 60_000); // Writing and reading 1,500 commits takes over 10 s on a busy runner.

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
