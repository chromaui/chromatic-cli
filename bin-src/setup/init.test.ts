import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import * as clack from '@clack/prompts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import pkg from '../../package.json';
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

let root: string;
let outsideFolder: string | undefined;
const previous = process.cwd();

// A folder outside the repository, owned by this test.
function outside() {
  outsideFolder ??= mkdtempSync(path.join(tmpdir(), 'init-test-outside-'));
  return outsideFolder;
}

function write(file: string, content: string) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), content);
}

function commit() {
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });
  execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=x', 'commit', '-qm', 'init'], {
    cwd: root,
  });
}

const changedFiles = () =>
  execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], {
    cwd: root,
    encoding: 'utf8',
  });

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'init-test-'));
  write('package.json', JSON.stringify({ name: 'root', private: true }));
  write('packages/app/package.json', JSON.stringify({ name: 'app' }));
  vi.stubEnv('CI', '1');
  vi.stubEnv('CHROMATIC_PROJECT_TOKEN', 'chpt_test');
});

afterEach(() => {
  process.chdir(previous);
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
  if (outsideFolder) rmSync(outsideFolder, { recursive: true, force: true });
  outsideFolder = undefined;
});

describe('init stops before writing anything', () => {
  it('when the folder is not in a git repository', async () => {
    write('packages/app/.storybook/main.ts', 'export default {}\n');
    process.chdir(root);

    await expect(main(['--yes', '--skip-install'])).rejects.toMatchObject({
      exitCode: 1,
      message: 'Not a git repository',
    });
    expect(clack.log.error).toHaveBeenCalledWith(
      'This folder is not in a git repository. Chromatic uses git history to pick baselines.'
    );
    expect(existsSync(path.join(root, 'chromatic.config.json'))).toBe(false);
    expect(existsSync(path.join(root, '.gitignore'))).toBe(false);
  });

  it('when the project folder has no package.json', async () => {
    write('packages/app/tests/vitest.config.ts', 'export default {}\n');
    commit();
    process.chdir(root);

    await expect(
      main(['--yes', '--skip-install', '--project', 'packages/app/tests'])
    ).rejects.toMatchObject({ exitCode: 1, message: 'No package.json in packages/app/tests' });
    expect(changedFiles()).toBe('');
  });

  it('when the framework it sets up has no config here or above', async () => {
    commit();
    process.chdir(root);

    await expect(
      main(['--yes', '--skip-install', '--project', 'packages/app', '--framework', 'playwright'])
    ).rejects.toMatchObject({ exitCode: 1, message: 'No Playwright config' });
    expect(changedFiles()).toBe('');
  });

  it('when --framework storybook names a package with no Storybook', async () => {
    write('packages/app/playwright.config.ts', 'export default {}\n');
    // A .storybook folder without a main config isn't a Storybook.
    write('packages/app/.storybook/preview.ts', 'export default {}\n');
    commit();
    process.chdir(root);

    await expect(
      main(['--yes', '--skip-install', '--project', 'packages/app', '--framework', 'storybook'])
    ).rejects.toMatchObject({ exitCode: 1, message: 'No Storybook' });
    expect(changedFiles()).toBe('');
  });

  it("when the build script's -c folder has no Storybook, even with a .storybook next to it", async () => {
    write('packages/app/.storybook/main.ts', 'export default {}\n');
    write(
      'packages/app/package.json',
      JSON.stringify({ name: 'app', scripts: { 'build-storybook': 'storybook build -c missing' } })
    );
    commit();
    process.chdir(root);

    await expect(
      main(['--yes', '--skip-install', '--project', 'packages/app', '--framework', 'storybook'])
    ).rejects.toMatchObject({ exitCode: 1, message: 'No Storybook' });
    expect(changedFiles()).toBe('');
  });

  it('when --framework storybook names a test package below a root Storybook', async () => {
    write('packages/app/playwright.config.ts', 'export default {}\n');
    write('.storybook/main.ts', 'export default {}\n');
    commit();
    process.chdir(root);

    await expect(
      main(['--yes', '--skip-install', '--project', 'packages/app', '--framework', 'storybook'])
    ).rejects.toMatchObject({ exitCode: 1, message: 'Nothing to set up in packages/app' });
    expect(changedFiles()).toBe('');
  });

  it('when --project names a file, not a folder', async () => {
    write('.storybook/main.ts', 'export default {}\n');
    commit();
    process.chdir(root);

    await expect(
      main(['--yes', '--skip-install', '--project', 'package.json', '--framework', 'storybook'])
    ).rejects.toMatchObject({ exitCode: 1, message: 'No directory at package.json' });
    expect(changedFiles()).toBe('');
  });

  it('when --framework storybook names a package whose Storybook builds from the root', async () => {
    write('.storybook/main.ts', 'export default {}\n');
    write('vitest.config.ts', 'export default {}\n');
    commit();
    process.chdir(root);

    await expect(
      main(['--yes', '--skip-install', '--project', 'packages/app', '--framework', 'storybook'])
    ).rejects.toMatchObject({ exitCode: 1, message: 'Nothing to set up in packages/app' });
    expect(changedFiles()).toBe('');
    // Points at the Storybook, not at the Vitest config next to it.
    expect(clack.log.error).toHaveBeenCalledWith(
      expect.stringContaining('Storybook builds from the repository root (.storybook)')
    );
  });
});

describe('init sets up', () => {
  it.each([
    [
      "the config's buildScriptName, with an absolute -c",
      (sb: string) => ({
        scripts: {
          'build-storybook': 'storybook build -c missing',
          'build:sb': `storybook build -c ${sb}`,
        },
        config: { buildScriptName: 'build:sb' },
      }),
    ],
    [
      "another script's -c folder when there's no build-storybook script",
      () => ({ scripts: { 'build:sb': 'storybook build -c sb' }, config: undefined }),
    ],
  ])('a Storybook found through %s', async (_name, layout) => {
    write('packages/app/sb/main.ts', 'export default {}\n');
    const { scripts, config } = layout(path.join(root, 'packages/app/sb'));
    write('packages/app/package.json', JSON.stringify({ name: 'app', scripts }));
    if (config) write('packages/app/chromatic.config.json', JSON.stringify(config));
    commit();
    process.chdir(root);
    // Nothing answers, so the token check gives up at once and init carries on.
    vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');

    await expect(
      main(['--yes', '--dry-run', '--project', 'packages/app', '--framework', 'storybook'])
    ).resolves.toBeUndefined();
    expect(changedFiles()).toBe('');
  });

  it.each([
    ['a folder in the package', () => 'sb', 'storybook build'],
    ['the repository root', () => '../..', 'storybook build'],
    ['a folder outside the repository', () => outside(), 'storybook build'],
    // The config's folder wins over a -c that names a file.
    ['a folder in the package, over a -c file', () => 'sb', 'storybook build -c README.md'],
  ])(
    "a Storybook in %s, found through the config's storybookConfigDir without --project",
    async (_name, configDirectory, build) => {
      const folder = path.resolve(root, 'packages/app', configDirectory());
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, 'main.ts'), 'export default {}\n');
      write('packages/app/README.md', '# app\n');
      write(
        'packages/app/package.json',
        JSON.stringify({ name: 'app', scripts: { 'build-storybook': build } })
      );
      write(
        'packages/app/chromatic.config.json',
        JSON.stringify({ storybookConfigDir: configDirectory() })
      );
      commit();
      process.chdir(root);
      vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');

      await expect(main(['--yes', '--dry-run'])).resolves.toBeUndefined();
      expect(changedFiles()).toBe('');
    }
  );
});

describe('init without a terminal', () => {
  it.each([[[]], [['--yes']], [['--skip-install']]])(
    "only reports doctor's fixes, each with its --apply command, with %j",
    async (flags) => {
      write('packages/app/.storybook/main.ts', 'export default {}\n');
      write(
        'packages/app/package.json',
        JSON.stringify({
          name: 'app',
          scripts: { 'build:storybook': 'storybook build' },
          devDependencies: { chromatic: '^18.10.0' },
        })
      );
      write(
        'packages/app/node_modules/chromatic/package.json',
        JSON.stringify({ name: 'chromatic', version: '18.10.0' })
      );
      commit();
      process.chdir(root);
      vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');

      // The missing build script still fails, as doctor would report it, and init exits 1.
      await expect(
        main(['--project', 'packages/app', '--framework', 'storybook', ...flags])
      ).rejects.toMatchObject({ exitCode: 1 });

      const shown = vi.mocked(clack.note).mock.calls.map(([text]) => String(text));
      // From the registry's latest release, so only a run that looked it up says how far behind.
      expect(shown).toContainEqual(
        expect.stringContaining('chromatic 18.10.0 is installed, 2 minor versions behind')
      );
      const app = (file: string) =>
        JSON.parse(readFileSync(path.join(root, 'packages/app', file), 'utf8'));
      expect(app('chromatic.config.json').buildScriptName).toBeUndefined();
      expect(app('package.json').devDependencies.chromatic).toBe('^18.10.0');
      expect(clack.log.success).not.toHaveBeenCalledWith(expect.stringMatching(/^Applied:/));
      const warned = vi
        .mocked(clack.log.warn)
        .mock.calls.map(([text]) => stripVTControlCharacters(String(text)))
        .join('\n')
        .split('\n');
      // This CLI's version, since npx would run the installed 18.10.0.
      const apply = `npx chromatic@${pkg.version} doctor --project packages/app --apply`;
      expect(warned).toContain(`  ${apply} buildScriptName.set`);
      expect(warned).toContain(`  ${apply} chromatic.update:minor`);
    }
  );
});

async function initInTerminal(argv: string[], buildScript = 'build-storybook') {
  write('.gitignore', '.env\nnode_modules\n');
  write('packages/app/.storybook/main.ts', 'export default {}\n');
  write(
    'packages/app/package.json',
    JSON.stringify({ name: 'app', scripts: { [buildScript]: 'storybook build' } })
  );
  commit();
  process.chdir(root);
  vi.stubEnv('CI', '');
  vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');
  const tty = [process.stdin, process.stdout].map((stream) => {
    const before = stream.isTTY;
    stream.isTTY = true;
    return () => (stream.isTTY = before);
  });

  try {
    return await main(['--project', 'packages/app', '--framework', 'storybook', ...argv]);
  } finally {
    for (const restore of tty) restore();
  }
}

describe('init in a terminal', () => {
  it('leaves .gitignore alone when the answer is no', async () => {
    vi.mocked(clack.confirm).mockResolvedValue(false);
    // The token matches CHROMATIC_PROJECT_TOKEN, so init doesn't ask for one or offer to save it.
    await initInTerminal(['--project-token', 'chpt_test']);

    expect(clack.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Add Chromatic's log files to .gitignore?" })
    );
    expect(changedFiles()).not.toContain('.gitignore');
  });

  it('applies a doctor fix the answer accepts, then checks again', async () => {
    vi.mocked(clack.confirm).mockResolvedValue(true);
    const step = vi.spyOn(clack.log, 'step');
    await initInTerminal(['--project-token', 'chpt_test'], 'build:storybook');

    expect(clack.log.success).toHaveBeenCalledWith(
      'Applied: Set buildScriptName to "build:storybook"'
    );
    const steps = step.mock.calls.map(([text]) => stripVTControlCharacters(String(text)));
    expect(steps.at(-1)).toMatch(/^Checked again: \d+ passed/);
    const config = readFileSync(path.join(root, 'packages/app/chromatic.config.json'), 'utf8');
    expect(JSON.parse(config).buildScriptName).toBe('build:storybook');
  });

  // .env is gitignored, so git status can't show a dry run writing it.
  it('writes no .env in a dry run, even when the answer to saving a typed token is yes', async () => {
    // Another token than CHROMATIC_PROJECT_TOKEN, so init offers to save it.
    vi.mocked(clack.password).mockResolvedValue('chpt_new');
    vi.mocked(clack.confirm).mockResolvedValue(true);
    await initInTerminal(['--dry-run']);

    const saved = vi.mocked(clack.log.success).mock.calls.map(([text]) => String(text));
    expect(saved).toContainEqual(expect.stringContaining('Would save the token to'));
    expect(existsSync(path.join(root, 'packages/app/.env'))).toBe(false);
    expect(existsSync(path.join(root, '.env'))).toBe(false);
    expect(changedFiles()).toBe('');
  });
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

describe('init in a monorepo', () => {
  it("uses the package manager of the project's own folder", async () => {
    write('packages/app/.storybook/main.ts', 'export default {}\n');
    write(
      'packages/app/package.json',
      JSON.stringify({ name: 'app', scripts: { 'build-storybook': 'storybook build' } })
    );
    // npm in the project, so the test runs no package manager that might need downloading.
    write('packages/app/package-lock.json', '{}');
    write('pnpm-lock.yaml', '');
    commit();
    process.chdir(path.join(root, 'packages/app'));
    vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');

    await main(['--yes', '--dry-run', '--skip-install', '--framework', 'storybook']);
    expect(changedFiles()).toBe('');

    const logged = vi.mocked(clack.log.info).mock.calls.map(([text]) => String(text));
    expect(logged.some((line) => line.startsWith('Package manager: npm'))).toBe(true);
  });

  it('sets up the nearest project to where init ran, not one above it', async () => {
    write('.storybook/main.ts', 'export default {}\n');
    write('packages/app/.storybook/main.ts', 'export default {}\n');
    write(
      'packages/app/package.json',
      JSON.stringify({ name: 'app', scripts: { 'build-storybook': 'storybook build' } })
    );
    commit();
    process.chdir(path.join(root, 'packages/app'));
    vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');

    await main(['--yes', '--skip-install']);

    expect(changedFiles()).toContain('packages/app/chromatic.config.json');
    expect(changedFiles()).not.toMatch(/^\?\? chromatic\.config\.json$/m);
    // TurboSnap reads paths from the package even when CI runs Chromatic from the root.
    expect(config()).toMatchObject({ storybookBaseDir: 'packages/app' });
  });

  it("keeps the config's own storybookBaseDir", async () => {
    write('packages/app/.storybook/main.ts', 'export default {}\n');
    write(
      'packages/app/package.json',
      JSON.stringify({ name: 'app', scripts: { 'build-storybook': 'storybook build' } })
    );
    // The user's own spelling, which differs from the one init would write.
    write('packages/app/chromatic.config.json', '{ "storybookBaseDir": "./packages/app" }\n');
    commit();
    process.chdir(path.join(root, 'packages/app'));
    vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');

    await main(['--yes', '--skip-install']);

    expect(config()).toMatchObject({ storybookBaseDir: './packages/app' });
  });
});

const config = () =>
  JSON.parse(readFileSync(path.join(root, 'packages/app/chromatic.config.json'), 'utf8'));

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
