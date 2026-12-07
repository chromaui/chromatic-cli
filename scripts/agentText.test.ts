// Checks the agent-facing text (AGENTS.md and the repo skills) against the repo, so a renamed file,
// a new feature recipe, or a new control-chromatic subcommand fails here instead of leaving the docs
// pointing at something that no longer exists.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const skill = '.agents/skills/verify-chromatic-cli';
const features = `${skill}/features`;
const tracked = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean);
const trackedPaths = new Set(
  tracked.flatMap((file) =>
    file.split('/').map((_, index, parts) => parts.slice(0, index + 1).join('/'))
  )
);
const agentText = tracked.filter(
  (file) => file === 'AGENTS.md' || (file.startsWith('.agents/skills/') && file.endsWith('.md'))
);

// Repo directories whose paths agent text names; other backticked paths are fixture or user paths.
const repoRoots = /^(node-src|bin-src|action-src|e2e|scripts|docs|\.agents|\.github)\//;

describe.each(agentText)('%s', (file) => {
  const text = readFileSync(file, 'utf8');

  it('links only to files that exist', () => {
    const missing = [...text.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)]
      .map(([, target]) => target)
      .filter((target) => !/^[a-z]+:/.test(target))
      .filter((target) => !trackedPaths.has(path.normalize(path.join(path.dirname(file), target))));
    expect(missing).toEqual([]);
  });

  it('names only repo paths that exist', () => {
    const missing = [...text.matchAll(/`([\w.-]+\/[\w./-]*)`/g)]
      .map(([, target]) => target.replace(/\/$/, ''))
      .filter((target) => repoRoots.test(`${target}/`))
      .filter(
        (target) =>
          !trackedPaths.has(target) && !trackedPaths.has(path.join(path.dirname(file), target))
      );
    expect(missing).toEqual([]);
  });
});

describe('verify-chromatic-cli feature map', () => {
  const index = readFileSync(`${features}/README.md`, 'utf8');
  const recipes = readdirSync(features).filter(
    (name) => name.endsWith('.md') && name !== 'README.md'
  );

  it('lists every feature file in its index, and nothing else', () => {
    const listed = [...index.matchAll(/^- \[[^\]]+\]\(\.\/([\w-]+\.md)\)/gm)].map(
      ([, name]) => name
    );
    expect(listed.toSorted()).toEqual(recipes.toSorted());
  });

  it.each(recipes)('%s has a title, a summary, and the four sections in order', (name) => {
    const text = readFileSync(`${features}/${name}`, 'utf8');
    expect(text).toMatch(/^# .+\n\n[^#\n].+\n/);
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
  const dispatched = [...helper.matchAll(/^ {2}([a-z0-9-]+)\) cmd_/gm)].map(([, name]) => name);
  const table = readFileSync(`${skill}/SKILL.md`, 'utf8').split('## Helpers')[1];
  const documented = [...table.matchAll(/^\| `(?:eval "\$\()?\$S ([a-z0-9-]+)/gm)].map(
    ([, name]) => name
  );
  expect(dispatched.length).toBeGreaterThan(10);
  expect(documented.toSorted()).toEqual(dispatched.toSorted());
});
