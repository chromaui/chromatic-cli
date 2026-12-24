import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import {
  checksFor,
  reactNativeApp,
  readConfig,
  root,
  titlesOf,
  turboSnapCheck,
  write,
} from './__fixtures__/reactNativeDoctorRepository';
import { main } from './doctor';
import { startFakeIndex } from './setup/chromaticIndex.fake';

// Doctor looks each token up once per run, so each test names its own.
async function withIndex(
  token: string,
  isReactNativeApp: boolean | undefined,
  features?: 'error' | 'not-json'
) {
  vi.stubEnv('CHROMATIC_PROJECT_TOKEN', token);
  const index = await startFakeIndex(
    { [token]: '6af754c5146235893e94bea3' },
    { isReactNativeApp, features }
  );
  vi.stubEnv('CHROMATIC_INDEX_URL', index.url);
  return index;
}

describe("doctor follows the project's own setting when the token tells it", () => {
  it('checks a React Native project as React Native, and removes TurboSnap without asking', async () => {
    reactNativeApp({ config: { onlyChanged: true } });
    const index = await withIndex('chpt_rn_project', true);
    try {
      const check = await turboSnapCheck();
      expect(check).toMatchObject({
        status: 'fail',
        title: "TurboSnap doesn't work with React Native Storybook",
      });
      expect(check?.fix?.question).toBeUndefined();
      expect(await titlesOf()).not.toMatch(/Chromatic builds this project/);

      await expect(main(['--skip-update-check', '--fix', '--yes'])).resolves.toBeUndefined();
      expect(readConfig()).toEqual({ projectId: 'Project:6af754c5146235893e94bea3' });
    } finally {
      await index.close();
    }
  });

  // Each of these alone makes doctor guess web, which the project's setting overrides.
  it.each([
    ['a prebuilt folder not built yet', 'chpt_rn_prebuilt', { storybookBuildDir: 'dist' }],
    [
      'a buildCommand',
      'chpt_rn_command',
      { buildCommand: 'nx run web:build-storybook', outputDir: 'dist' },
    ],
  ])(
    'checks a React Native project with %s as React Native, warns, and removes TurboSnap',
    async (_name, token, config) => {
      reactNativeApp({ config: { ...config, onlyChanged: true } });
      const index = await withIndex(token, true);
      try {
        const titles = await titlesOf();
        expect(titles).toMatch(/Chromatic builds this project as a React Native app/);
        expect(titles).toMatch(/TurboSnap doesn't work with React Native Storybook/);

        await main(['--skip-update-check', '--fix', '--yes']).catch(() => undefined);
        expect(readConfig()).not.toHaveProperty('onlyChanged');
      } finally {
        await index.close();
      }
    }
  );

  it('warns when a React Native project has a web Storybook config here, and --yes applies its fixes', async () => {
    reactNativeApp({
      configDirectory: '.storybook',
      main: "export default { framework: '@storybook/react-vite' }\n",
      config: { onlyChanged: true },
    });
    const index = await withIndex('chpt_rn_web_config', true);
    try {
      const checks = await checksFor();
      expect(checks).toContainEqual(
        expect.objectContaining({
          status: 'warn',
          title: 'Chromatic builds this project as a React Native app',
        })
      );
      expect(checks.map((check) => check.title)).toContain('No Storybook found at .rnstorybook');

      // The project's setting decides how Chromatic builds it, so its fixes don't ask.
      await main(['--skip-update-check', '--fix', '--yes']).catch(() => undefined);
      expect(readConfig()).toEqual({
        storybookConfigDir: '.storybook',
        projectId: 'Project:6af754c5146235893e94bea3',
      });
    } finally {
      await index.close();
    }
  });

  it('checks a React Native app linked to a web project as web, and warns', async () => {
    reactNativeApp({ config: { onlyChanged: true } });
    const index = await withIndex('chpt_web_project', undefined);
    try {
      const checks = await checksFor();
      const titles = checks.map((check) => check.title).join('\n');
      expect(titles).toMatch(/Chromatic builds this project as a web Storybook/);
      expect(titles).toMatch(/TurboSnap is on/);
      expect(titles).not.toMatch(/React Native Storybook 9/);
    } finally {
      await index.close();
    }
  });

  it("doesn't take a React Native token from the root's .env for a web package", async () => {
    write('.env', 'CHROMATIC_PROJECT_TOKEN=chpt_rn_root\n');
    write('package.json', { name: 'root', private: true });
    write(
      'packages/ui/.storybook/main.ts',
      "export default { framework: '@storybook/react-vite' }\n"
    );
    write('packages/ui/package.json', {
      name: 'ui',
      scripts: { 'build-storybook': 'storybook build' },
      devDependencies: { storybook: '^9.1.0', chromatic: '^18' },
    });
    write('packages/ui/chromatic.config.json', { onlyChanged: true });
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
    execFileSync('git', ['add', '-A'], { cwd: root });
    execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=x', 'commit', '-qm', 'init'], {
      cwd: root,
    });
    process.chdir(root);
    // The CLI doesn't load the token from the root's .env for doctor, so only that file has it.
    vi.stubEnv('CHROMATIC_PROJECT_TOKEN', undefined);
    const index = await startFakeIndex(
      { chpt_rn_root: '6af754c5146235893e94bea3' },
      { isReactNativeApp: true }
    );
    vi.stubEnv('CHROMATIC_INDEX_URL', index.url);
    try {
      await main(['--project', 'packages/ui', '--skip-update-check', '--fix', '--yes']);
      const config = JSON.parse(
        readFileSync(path.join(root, 'packages/ui/chromatic.config.json'), 'utf8')
      );
      expect(config).toEqual({ onlyChanged: true });
    } finally {
      await index.close();
    }
  });

  it("doesn't warn for a web build in a React Native package linked to a web project", async () => {
    reactNativeApp({ config: { buildCommand: 'nx run web:build-storybook', outputDir: 'dist' } });
    const index = await withIndex('chpt_web_command', undefined);
    try {
      expect(await titlesOf()).not.toMatch(/React Native/);
    } finally {
      await index.close();
    }
  });

  it.each(['error', 'not-json'] as const)(
    'guesses from the files when the lookup gets back %s',
    async (features) => {
      reactNativeApp({ config: { onlyChanged: true } });
      const index = await withIndex(`chpt_features_${features}`, undefined, features);
      try {
        const check = await turboSnapCheck();
        expect(check).toMatchObject({
          title: "TurboSnap doesn't work with React Native Storybook",
        });
        expect(check?.fix?.question).toMatch(/Does Chromatic build this package/);
        expect(await titlesOf()).not.toMatch(/Chromatic builds this project/);
      } finally {
        await index.close();
      }
    }
  );
});
