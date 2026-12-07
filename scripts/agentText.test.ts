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
  repoPaths.has(target) || repoPaths.has(path.normalize(path.join(path.dirname(from), target)));
const agentText = files.filter(
  (file) => file === 'AGENTS.md' || (file.startsWith('.agents/skills/') && file.endsWith('.md'))
);
const withoutFences = (text: string) => text.replaceAll(/^```[\S\s]*?^```/gm, '');

// Backticked paths under these roots must exist. Write a path in a user's project or a fixture as
// `./e2e/login.spec.ts` or under a placeholder such as `packages/ui/`, which this doesn't check.
const repoRoots = /^(node-src|bin-src|action-src|e2e|scripts|docs|\.agents|\.github)\//;

describe.each(agentText)('%s', (file) => {
  const text = readFileSync(file, 'utf8');

  it('links only to files that exist', () => {
    const missing = [...text.matchAll(/\]\(<?([^\s#)>]+)[^)]*\)/g)]
      .map(([, target]) => target)
      .filter((target) => !/^[a-z]+:/.test(target) && !exists(target, file));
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
  const dispatched = [...helper.matchAll(/^ {2}([\d|a-z-]+)\) /gm)].flatMap(([, names]) =>
    names.split('|')
  );
  const table = readFileSync(`${skill}/SKILL.md`, 'utf8').split('## Helpers')[1].split('\n## ')[0];
  const documented = [...table.matchAll(/^\| `(?:eval "\$\()?\$S ([\da-z-]+)/gm)].map(
    ([, name]) => name
  );
  expect(dispatched.length).toBeGreaterThan(10);
  expect(documented.toSorted()).toEqual(dispatched.toSorted());
});
