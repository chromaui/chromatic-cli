// Checks the agent-facing text (AGENTS.md and the repo skills) against the repo, so a renamed file,
// a new feature recipe, or a new control-chromatic subcommand fails here instead of leaving the docs
// pointing at something that no longer exists.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const skill = '.agents/skills/verify-chromatic-cli';
const features = `${skill}/features`;
// Untracked files count too, so a new recipe passes before `git add`.
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
  encoding: 'utf8',
})
  .split('\n')
  .filter((file) => file && existsSync(file));
const repoPaths = new Set(
  files.flatMap((file) =>
    file.split('/').map((_, index, parts) => parts.slice(0, index + 1).join('/'))
  )
);
const exists = (target: string, from: string) =>
  repoPaths.has(target) ||
  repoPaths.has(path.posix.normalize(path.posix.join(path.posix.dirname(from), target)));
const agentText = files.filter(
  (file) => file === 'AGENTS.md' || (file.startsWith('.agents/skills/') && file.endsWith('.md'))
);
// Code blocks hold commands and files written into fixtures, not references to this repo.
const withoutFences = (text: string) => text.replaceAll(/^(```|~~~)[\S\s]*?^\1/gm, '');

// Backticked paths under these roots must exist. Only roots no user project has are checked, since
// recipes also name paths such as `e2e/login.spec.ts` or `.github/workflows/` in a user's project.
const repoRoots = /^(node-src|bin-src|action-src|\.agents)\//;

describe.each(agentText)('%s', (file) => {
  const text = withoutFences(readFileSync(file, 'utf8'));

  it('links only to files that exist', () => {
    const missing = [...text.matchAll(/\]\(<?([^\s#)>]+)[^)]*\)/g)]
      .map(([, target]) => target)
      // Markdown resolves a link from its document's directory, never from the repo root.
      .filter(
        (target) =>
          !/^[a-z]+:/.test(target) &&
          !repoPaths.has(path.posix.normalize(path.posix.join(path.posix.dirname(file), target)))
      );
    expect(missing).toEqual([]);
  });

  it('names only repo paths that exist', () => {
    const missing = [...text.matchAll(/`([\w.-]+\/[\w./*-]*)(?::\d+(?:-\d+)?)?`/g)]
      .map(([, target]) => target.replace(/(\/\*{1,2})?\/?$/, ''))
      .filter((target) => repoRoots.test(`${target}/`) && !target.includes('*'))
      .filter((target) => !exists(target, file));
    expect(missing).toEqual([]);
  });
});

describe('verify-chromatic-cli feature map', () => {
  const index = readFileSync(`${features}/README.md`, 'utf8');
  const recipes = files
    .filter((file) => path.dirname(file) === features && file.endsWith('.md'))
    .map((file) => path.basename(file))
    .filter((name) => name !== 'README.md');

  it('lists every feature file in its index, and nothing else', () => {
    const listed = [...index.matchAll(/^- \[[^\]]+]\(\.\/([\w-]+\.md)\)/gm)].map(
      ([, name]) => name
    );
    expect(listed.toSorted()).toEqual(recipes.toSorted());
  });

  it.each(recipes)('%s has a title, a summary, and the four sections in order', (name) => {
    const text = withoutFences(readFileSync(`${features}/${name}`, 'utf8'));
    expect(text).toMatch(/^# .+\n\n[^\n#].+\n/);
    expect([...text.matchAll(/^## (.+)$/gm)].map(([, heading]) => heading)).toEqual([
      'Sub-features',
      'How to get to it (user POV)',
      'Driving it with control-chromatic',
      'Gotchas',
    ]);
    expect(text.split(/^## /m)[3]).toMatch(/^Driving it with control-chromatic\n\nPreconditions:/);
  });
});

it("documents every control-chromatic subcommand in SKILL.md's helper table, and nothing else", () => {
  const helper = readFileSync(`${skill}/scripts/control-chromatic`, 'utf8');
  const dispatcher = helper.slice(helper.lastIndexOf('case "$sub" in'));
  const dispatched = [...dispatcher.matchAll(/^ {2}([\d|a-z-]+)\)/gm)].flatMap(([, names]) =>
    names.split('|')
  );
  const table = readFileSync(`${skill}/SKILL.md`, 'utf8').split('## Helpers')[1].split('\n## ')[0];
  const documented = [...table.matchAll(/^\| `(?:eval "\$\()?\$S ([\da-z-]+)/gm)].map(
    ([, name]) => name
  );
  expect(dispatched.length).toBeGreaterThan(10);
  expect(documented.toSorted()).toEqual(dispatched.toSorted());
});
