import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, expect, it } from 'vitest';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function repo(files: Record<string, string>) {
  const root = mkdtempSync(path.join(tmpdir(), 'fanout-'));
  roots.push(root);
  mkdirSync(path.join(root, 'scripts'));
  copyFileSync(new URL('fanout.mjs', import.meta.url), path.join(root, 'scripts/fanout.mjs'));
  write(root, files);
  return root;
}

function write(root: string, files: Record<string, string>) {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
}

const lists = (changeTypes: Record<string, string[]>) =>
  JSON.stringify({
    changeTypes: Object.fromEntries(
      Object.entries(changeTypes).map(([name, files]) => [name, { task: name, files }])
    ),
  });

function fanout(root: string, ...args: string[]) {
  return spawnSync('node', ['scripts/fanout.mjs', ...args], { cwd: root, encoding: 'utf8' });
}

it('compares each side with its own list, so a reshape that moves code shows what it saves', () => {
  const root = repo({
    'scripts/fanout.json': lists({ 'git-call': ['src/git.ts', 'src/git.test.ts', 'docs.md'] }),
    'src/git.ts': 'x'.repeat(4000),
    'src/git.test.ts': 'x'.repeat(2000),
    'docs.md': 'x'.repeat(400),
  });
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root });
  git('init', '-q');
  git('add', '-A');
  git(
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    'base'
  );
  // The reshape deletes git.ts for a smaller module and rewrites the list; the base keeps its own.
  rmSync(path.join(root, 'src/git.ts'));
  write(root, {
    'scripts/fanout.json': lists({ 'git-call': ['src/repo.ts', 'src/git.test.ts'] }),
    'src/repo.ts': 'x'.repeat(1200),
  });

  const result = fanout(root, '--base', 'HEAD');

  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  expect(result.stdout).toContain(
    '| `git-call` | 3 (1 core, 1 test, 1 guidance) | 2 (1 core, 1 test, 0 guidance) | 1.6k | 0.8k | -0.8k |'
  );

  // A mistyped ref is named as such, not measured as a ref from before the script.
  const typo = fanout(root, '--base', 'HAED');
  expect(typo.status).toBe(2);
  expect(typo.stderr).toContain('--base HAED is not a commit');
});

it('fails and names a listed file that no longer exists', () => {
  const root = repo({
    'scripts/fanout.json': lists({ 'add-option': ['src/options.ts', 'src/gone.ts'] }),
    'src/options.ts': 'x',
  });

  const result = fanout(root);

  expect(result.status).toBe(1);
  expect(result.stderr).toContain('add-option: src/gone.ts');
  expect(result.stderr).not.toContain('src/options.ts');
});
