import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import * as clack from '@clack/prompts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { main } from './doctor';

vi.mock('@clack/prompts', async (importOriginal) => {
  const original = await importOriginal<typeof import('@clack/prompts')>();
  return { ...original, select: vi.fn(original.select) };
});

let root: string;
const previous = process.cwd();

// A package with a Storybook, set up with Chromatic when it has a config file.
function writeStorybookPackage(name: string, config?: object) {
  const directory = path.join(root, 'packages', name);
  mkdirSync(path.join(directory, '.storybook'), { recursive: true });
  writeFileSync(path.join(directory, '.storybook', 'main.ts'), 'export default {}\n');
  writeFileSync(
    path.join(directory, 'package.json'),
    JSON.stringify({
      name,
      scripts: { 'build-storybook': 'storybook build' },
      devDependencies: { chromatic: '^18.0.0', storybook: '^9.0.0' },
    })
  );
  if (config) writeFileSync(path.join(directory, 'chromatic.config.json'), JSON.stringify(config));
}

function commit() {
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });
  execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=x', 'commit', '-qm', 'init'], {
    cwd: root,
  });
}

// Runs doctor from a folder of the test repository, in a terminal or not, and returns what it
// printed, line by line, and what it threw.
async function doctor(argv: string[], { from = '.', terminal = false } = {}) {
  process.chdir(path.join(root, from));
  if (terminal) {
    vi.stubEnv('CI', '');
    vi.stubEnv('NODE_ENV', 'production');
  }
  const streams = [process.stdin, process.stdout];
  const before = streams.map((stream) => stream.isTTY);
  if (terminal) for (const stream of streams) stream.isTTY = true;
  const written: string[] = [];
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    written.push(String(chunk));
    return true;
  });
  let error: unknown;
  try {
    await main(['--skip-update-check', ...argv]);
  } catch (err) {
    error = err;
  } finally {
    write.mockRestore();
    for (const [index, stream] of streams.entries()) stream.isTTY = before[index];
  }
  const lines = stripVTControlCharacters(written.join(''))
    .split('\n')
    // Without the frame's and box's borders, so a line reads as it shows.
    .map((line) =>
      line
        .replaceAll('\u00A0', ' ')
        .replace(/^[│◇●◆▲■└┌├]\s+/, '')
        .replace(/\s*│$/, '')
    )
    .filter((line) => line && line !== '│');
  return { lines, error };
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'doctor-projects-')));
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'root' }));
  vi.stubEnv('CI', '1');
  // Nothing answers, so a token in the shell never reaches Chromatic.
  vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');
  vi.stubEnv('CHROMATIC_PROJECT_TOKEN', undefined);
});

afterEach(() => {
  process.chdir(previous);
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe('doctor at a monorepo root in a terminal', () => {
  it('checks the one set-up project under its own header, and lists the ones not set up', async () => {
    writeStorybookPackage('ui', { onlyChanged: 'true,' });
    writeStorybookPackage('docs');
    commit();

    const { lines, error } = await doctor([], { terminal: true });

    expect(error).toMatchObject({ exitCode: 1, message: 'Some checks failed' });
    expect(clack.select).not.toHaveBeenCalled();
    expect(lines).toContain('Found 2 projects; checking the 1 with Chromatic set up.');
    expect(lines).toContain('Project packages/ui · Storybook 9.0');
    expect(lines).toContain('packages/ui · Storybook 9.0: 6 passed · 1 warning · 1 failed');
    const notSetUp = lines.indexOf('Not set up with Chromatic:');
    expect(lines.slice(notSetUp + 1, notSetUp + 5)).toEqual([
      'packages/docs · Storybook 9.0',
      'Run npx chromatic init --project <dir> to add one.',
      "Run npx chromatic doctor --skip-update-check --fix to fix what's marked fixable.",
      '1 project · 6 passed · 1 warning · 1 failed',
    ]);
  });

  it('asks which project to check, then checks it as from inside it', async () => {
    writeStorybookPackage('ui', {});
    writeStorybookPackage('web', { onlyChanged: 'true,' });
    writeStorybookPackage('docs');
    commit();
    vi.mocked(clack.select).mockImplementationOnce(async ({ options }) => {
      const web = options.find((option) => String(option.label).startsWith('packages/web'));
      return web?.value;
    });

    const { lines, error } = await doctor([], { terminal: true });

    expect(error).toMatchObject({ exitCode: 1, message: 'Some checks failed' });
    expect(vi.mocked(clack.select).mock.calls[0][0].message).toBe(
      'Found 2 projects with Chromatic set up. Which one should doctor check?'
    );
    expect(lines).toContain('Next time, pass --project packages/web to skip the question.');
    expect(lines.some((line) => line.startsWith('Project packages/'))).toBe(false);
    const notSetUp = lines.indexOf('Not set up with Chromatic:');
    expect(lines.slice(notSetUp + 1, notSetUp + 5)).toEqual([
      'packages/docs · Storybook 9.0',
      'Run npx chromatic init --project <dir> to add one.',
      "Run npx chromatic doctor --skip-update-check --project packages/web --fix to fix what's marked fixable.",
      '6 passed · 1 warning · 1 failed',
    ]);
  });

  it("runs a picked test project in its framework's mode, and names it in the closing hint", async () => {
    writeStorybookPackage('ui', {});
    const e2e = path.join(root, 'packages', 'e2e');
    mkdirSync(e2e, { recursive: true });
    writeFileSync(path.join(e2e, 'package.json'), JSON.stringify({ name: 'e2e' }));
    writeFileSync(path.join(e2e, 'playwright.config.ts'), 'export default {}\n');
    writeFileSync(path.join(e2e, 'chromatic.config.json'), '{"onlyChanged":true}');
    commit();
    vi.mocked(clack.select).mockImplementationOnce(async ({ options }) => {
      const picked = options.find((option) => String(option.label).startsWith('packages/e2e'));
      return picked?.value;
    });

    const { lines } = await doctor([], { terminal: true });

    expect(lines).toContain('✔ Found Playwright config at playwright.config.ts');
    expect(lines).toContain('▲ onlyChanged has no effect on Playwright tests');
    expect(lines).toContain(
      "Run npx chromatic doctor --skip-update-check --playwright --project packages/e2e --fix to fix what's marked fixable."
    );
  });

  it('lists the projects not set up and stops when none is set up', async () => {
    writeStorybookPackage('docs');
    commit();

    const { lines, error } = await doctor([], { terminal: true });

    expect(error).toBeUndefined();
    const found = lines.indexOf('Found 1 project; checking the 0 with Chromatic set up.');
    expect(lines.slice(found + 1)).toEqual([
      'Not set up with Chromatic:',
      'packages/docs · Storybook 9.0',
      'Run npx chromatic init --project <dir> to add one.',
      'No project has Chromatic set up yet.',
    ]);
  });
});

describe('doctor --fix without a terminal', () => {
  it("applies nothing, and says to add --yes to apply what doesn't ask", async () => {
    writeStorybookPackage('ui', { onlyChanged: 'true,' });
    commit();

    const { lines } = await doctor(['--fix'], { from: 'packages/ui' });

    const skipped = lines.indexOf(
      "Didn't apply fixes: doctor can't ask to confirm them (no terminal, CI, --ci, --debug or --no-interactive)."
    );
    expect(lines.slice(skipped + 1)).toEqual([
      'Run npx chromatic doctor --skip-update-check --fix --yes to apply the ones that ask no question.',
      '6 passed · 1 warning · 1 failed',
    ]);
  });
});

describe('which project doctor checks from a subfolder', () => {
  it('checks a set-up package that has no Storybook or test config', async () => {
    const library = path.join(root, 'packages', 'lib');
    mkdirSync(path.join(library, 'src'), { recursive: true });
    writeFileSync(path.join(library, 'package.json'), JSON.stringify({ name: 'lib' }));
    writeFileSync(path.join(library, 'chromatic.config.json'), '{}');
    writeStorybookPackage('ui', {});
    commit();

    const { lines } = await doctor([], { from: 'packages/lib/src' });

    expect(lines).toContain('✔ Read chromatic.config.json');
    expect(lines).toContain('✖ No Storybook found at .storybook');
  });

  it('checks the project around a package that is not set up', async () => {
    mkdirSync(path.join(root, '.storybook'), { recursive: true });
    writeFileSync(path.join(root, '.storybook', 'main.ts'), 'export default {}\n');
    writeFileSync(path.join(root, 'chromatic.config.json'), '{}');
    const tool = path.join(root, 'packages', 'tool');
    mkdirSync(tool, { recursive: true });
    writeFileSync(path.join(tool, 'package.json'), JSON.stringify({ name: 'tool' }));
    // Another set-up project, so only the containing project's branch checks the root alone.
    writeStorybookPackage('ui', {});
    commit();

    const { lines } = await doctor([], { from: 'packages/tool' });

    // The root's package.json, without Storybook, is the one checked.
    expect(lines).toContain('✔ Found Storybook at .storybook/main.ts');
    expect(lines).toContain('▲ Storybook version not found');
  });

  it('checks the folder it runs in outside a git repository', async () => {
    writeStorybookPackage('ui', {});

    const { lines } = await doctor([], { from: 'packages/ui' });

    expect(lines).toContain('✔ Found Storybook at .storybook/main.ts');
    expect(lines).toContain('✖ Not a git repository');
  });
});
