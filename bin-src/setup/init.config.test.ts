import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import * as clack from '@clack/prompts';
import { describe, expect, it, vi } from 'vitest';

import { commit, config, root, write } from './__fixtures__/initRepository';
import { startFakeIndex } from './chromaticIndex.fake';
import { main } from './init';

vi.mock('@clack/prompts', async (importOriginal) => {
  const original = await importOriginal<typeof import('@clack/prompts')>();
  return {
    ...original,
    confirm: vi.fn(),
    note: vi.fn(),
    password: vi.fn(),
    log: { ...original.log, error: vi.fn(), info: vi.fn(), success: vi.fn(), warn: vi.fn() },
  };
});

// Installs succeed without the network; other commands, such as reading npm's config, run.
vi.mock('execa', async (importOriginal) => {
  const original = await importOriginal<typeof import('execa')>();
  const execa = (command: string, args: string[], options: object) =>
    args[0] === 'install' ? Promise.resolve({}) : original.execa(command, args, options);
  return { ...original, execa };
});

// The registry, as doctor's update check reads it: a release a year old, past any release-age gate.
vi.mock('../../node-src/lib/checkForUpdates', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../node-src/lib/checkForUpdates')>();
  const published = {
    '18.10.0': '2025-01-01T00:00:00.000Z',
    '18.12.0': '2025-01-01T00:00:00.000Z',
  };
  return { ...original, fetchReleases: async () => ({ latest: '18.12.0', published }) };
});

describe('init with an existing config', () => {
  it.each([
    ['storybook', {}],
    ['cypress', { cypress: true }],
  ])('keeps only the framework --framework %s names', async (framework, flags) => {
    write('packages/app/.storybook/main.ts', 'export default {}\n');
    write('packages/app/cypress.config.ts', 'export default {}\n');
    write('packages/app/playwright.config.ts', 'export default {}\n');
    write(
      'packages/app/package.json',
      JSON.stringify({ name: 'app', scripts: { 'build-storybook': 'storybook build' } })
    );
    write('packages/app/chromatic.config.json', '{ "playwright": true }\n');
    commit();
    process.chdir(root);
    vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');

    await main(['--yes', '--skip-install', '--project', 'packages/app', '--framework', framework]);

    const config = readFileSync(path.join(root, 'packages/app/chromatic.config.json'), 'utf8');
    expect(JSON.parse(config)).not.toHaveProperty('playwright');
    expect(JSON.parse(config)).toMatchObject(flags);
    const logged = vi.mocked(clack.log.success).mock.calls.map(([text]) => String(text));
    expect(logged.some((line) => line.includes('removed "playwright"'))).toBe(true);
  });

  it.each([
    [
      '.',
      'storybook',
      'playwright: true, vitest: true',
      'In chromatic.config.json5, remove "vitest", "playwright".',
    ],
    [
      'packages/app',
      'cypress',
      'playwright: true',
      'In packages/app/chromatic.config.json5, set "cypress": true, "storybookBaseDir": "packages/app" and remove "playwright".',
    ],
    [
      'packages/app',
      'cypress',
      'onlyChanged: false',
      'In packages/app/chromatic.config.json5, set "cypress": true, "storybookBaseDir": "packages/app".',
    ],
  ])(
    "says which keys to set and which to remove in a JSON5 config it can't edit, in %s for %s with %s",
    async (project, framework, keys, instruction) => {
      write('.storybook/main.ts', 'export default {}\n');
      write('packages/app/cypress.config.ts', 'export default {}\n');
      const json5 = `{\n  // set up by hand\n  ${keys},\n}\n`;
      const configFile = path.join(root, project, 'chromatic.config.json5');
      writeFileSync(configFile, json5);
      commit();
      process.chdir(root);
      vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');

      // The closing check fails on the config init had to leave as it is.
      await expect(
        main(['--yes', '--skip-install', '--project', project, '--framework', framework])
      ).rejects.toMatchObject({ exitCode: 1 });

      expect(readFileSync(configFile, 'utf8')).toBe(json5);
      const warned = vi.mocked(clack.log.warn).mock.calls.map(([text]) => String(text));
      expect(warned).toContainEqual(expect.stringContaining(instruction));
    }
  );

  it('keeps the framework the config names when setups are equally near', async () => {
    write('packages/app/.storybook/main.ts', 'export default {}\n');
    write('packages/app/playwright.config.ts', 'export default {}\n');
    write('packages/app/chromatic.config.json', '{ "playwright": true }\n');
    // Run from below the project, so reading the config where init ran finds none.
    write('packages/app/src/index.ts', '');
    commit();
    process.chdir(path.join(root, 'packages/app/src'));
    vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');

    await main(['--skip-install']);

    const config = readFileSync(path.join(root, 'packages/app/chromatic.config.json'), 'utf8');
    expect(JSON.parse(config)).toMatchObject({ playwright: true });
  });
});

describe('init with a gitTimeout in the config', () => {
  it('stops a git command after that many seconds', async () => {
    write('packages/app/.storybook/main.ts', 'export default {}\n');
    write('packages/app/chromatic.config.json', '{ "gitTimeout": 1 }\n');
    commit();
    process.chdir(path.join(root, 'packages/app'));
    vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');
    // A git that answers after a tenth of a second, well within one second and long past one
    // millisecond, except for the project scan, which takes longer than one second and well
    // under the 20-second default.
    const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    const bin = mkdtempSync(path.join(tmpdir(), 'init-git-'));
    writeFileSync(
      path.join(bin, 'git'),
      `#!/bin/sh\nsleep 0.1\n[ "$1" = ls-files ] && sleep 3\nexec '${realGit}' "$@"\n`,
      { mode: 0o755 }
    );
    vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH}`);

    try {
      await expect(main(['--yes', '--skip-install', '--dry-run'])).rejects.toThrow(
        'Git command timed out after 1000ms: git ls-files'
      );
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  });
});

describe("init writes the project token's project ID", () => {
  const id = '6af754c5146235893e94bea3';

  async function initApp(project: { readsId?: boolean } = {}, appId = id, argv: string[] = []) {
    write('packages/app/.storybook/main.ts', 'export default {}\n');
    write(
      'packages/app/package.json',
      JSON.stringify({ name: 'app', scripts: { 'build-storybook': 'storybook build' } })
    );
    commit();
    process.chdir(root);
    const other = '0123456789abcdef01234567';
    const index = await startFakeIndex({ chpt_test: appId, chpt_other: other }, project);
    vi.stubEnv('CHROMATIC_INDEX_URL', index.url);
    try {
      await main(['--yes', '--skip-install', '--project', 'packages/app', ...argv]);
    } finally {
      await index.close();
    }
  }

  it('when Chromatic tells it', async () => {
    await initApp();

    expect(config().projectId).toBe(`Project:${id}`);
  });

  it('and checks it against the token init used, not another one in the environment', async () => {
    vi.stubEnv('CHROMATIC_PROJECT_TOKEN', 'chpt_other');
    await initApp({}, id, ['--project-token', 'chpt_test']);

    expect(config().projectId).toBe(`Project:${id}`);
    const shown = vi.mocked(clack.note).mock.calls.map(([text]) => String(text));
    expect(shown.join('\n')).not.toContain("another project's");
  });

  it('but still warns when the token it used is set only for this run', async () => {
    vi.stubEnv('CHROMATIC_PROJECT_TOKEN', undefined);
    await initApp({}, id, ['--project-token', 'chpt_test']);

    expect(config().projectId).toBe(`Project:${id}`);
    const shown = vi.mocked(clack.note).mock.calls.map(([text]) => String(text));
    expect(shown.join('\n')).toContain('No project token in this environment');
  });

  it('and still offers to move a token in the config file to .env', async () => {
    write('packages/app/chromatic.config.json', '{ "projectToken": "chpt_test" }\n');

    await initApp();

    const warned = vi.mocked(clack.log.warn).mock.calls.map(([text]) => String(text));
    expect(warned).toContainEqual(expect.stringContaining('--apply projectToken.moveToEnv'));
  });

  it("and skips it, without failing, when Chromatic won't tell a project token its project", async () => {
    await initApp({ readsId: false });

    expect(config()).not.toHaveProperty('projectId');
  });

  it("and skips an ID that isn't a project ID", async () => {
    await initApp({}, 'chpt_not_an_id');

    expect(config()).not.toHaveProperty('projectId');
  });

  it('but keeps a projectId the config already has', async () => {
    write(
      'packages/app/chromatic.config.json',
      '{ "projectId": "Project:0123456789abcdef01234567" }\n'
    );

    await initApp();

    expect(config().projectId).toBe('Project:0123456789abcdef01234567');
    const warned = vi.mocked(clack.log.warn).mock.calls.map(([text]) => String(text));
    expect(warned).toContainEqual(expect.stringContaining(`project token is for Project:${id}`));
  });
});
