import { mkdir, mkdtemp, rm, symlink, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { traceChangedFiles } from '.';
import { makeInput } from './__fixtures__/traceChangedFilesInput';
import { readStatsFile } from './stats/readStatsFile';
import { traceChangedFiles as traceChangedFilesV2 } from './v2';

const { scopeSetTag, scopeSetContext } = vi.hoisted(() => ({
  scopeSetTag: vi.fn(),
  scopeSetContext: vi.fn(),
}));

vi.mock('@sentry/node', () => ({
  captureException: vi.fn(),
  withScope: vi.fn(async (callback) =>
    callback({ setTag: scopeSetTag, setContext: scopeSetContext })
  ),
}));

vi.mock('./stats/readStatsFile', () => ({
  readStatsFile: vi.fn(),
}));

vi.mock('./v1', () => ({
  traceChangedFiles: vi.fn(),
}));

vi.mock('./v2', () => ({
  traceChangedFiles: vi.fn(),
}));

vi.mock('./v2/projectFiles', () => ({
  realProjectFiles: vi.fn(),
}));

describe('traceChangedFiles', () => {
  describe('when --untraced matches a Storybook config file', () => {
    let rootPath: string;
    let configDirectory: string;
    beforeEach(async () => {
      rootPath = await mkdtemp(path.join(tmpdir(), 'chromatic-untraced-config-'));
      configDirectory = path.join(rootPath, 'packages/ui/config/sb');
      await mkdir(configDirectory, { recursive: true });
      for (const fileName of [
        'main.ts',
        'preview.tsx',
        'preview-head.html',
        'preview-body.html',
        'manager.ts',
        'manager-head.html',
        'mocks.json',
      ]) {
        await writeFile(path.join(configDirectory, fileName), '');
      }
    });
    afterEach(async () => {
      await rm(rootPath, { recursive: true, force: true });
    });

    const contextWith = (
      untraced: string[],
      turboSnap?: object,
      storybookConfigDirectory = configDirectory
    ) => {
      const context = makeInput();
      return {
        ...context,
        turboSnap,
        options: { untraced },
        git: { changedFiles: [], rootPath },
        storybook: { ...context.storybook, configDir: storybookConfigDirectory },
      };
    };

    it('warns once that it can miss changes to them, even when nothing changed', async () => {
      const input = contextWith(['packages/ui/config/sb/**'], {});

      await traceChangedFiles(input);

      expect(input.log.warn).toHaveBeenCalledOnce();
      const [message] = vi.mocked(input.log.warn).mock.calls[0];
      expect(message).toContain('TurboSnap can miss changes to untraced Storybook config files');
      expect(message).toContain('packages/ui/config/sb/main.ts');
      expect(message).toContain('packages/ui/config/sb/preview.tsx');
      expect(message).toContain('packages/ui/config/sb/preview-head.html');
      expect(message).toContain('packages/ui/config/sb/preview-body.html');
      expect(message).toContain('packages/ui/config/sb/**');
      expect(message).not.toContain('manager.ts');
      expect(message).not.toContain('manager-head.html');
    });

    it('matches the real path of a symlinked config directory, as TurboSnap 2.0 does', async () => {
      const linkedDirectory = path.join(rootPath, 'packages/ui/.storybook');
      await symlink(configDirectory, linkedDirectory);
      const input = contextWith(['packages/ui/config/sb/preview.*'], {}, linkedDirectory);

      await traceChangedFiles(input);

      expect(input.log.warn).toHaveBeenCalledOnce();
      expect(vi.mocked(input.log.warn).mock.calls[0][0]).toContain(
        'packages/ui/config/sb/preview.tsx'
      );
    });

    it('stays quiet when the globs match only files off the allowlist', async () => {
      const input = contextWith(['packages/ui/config/sb/*.json', '**/manager.ts'], {});

      await traceChangedFiles(input);

      expect(input.log.warn).not.toHaveBeenCalled();
      expect(input.log.debug).not.toHaveBeenCalledWith(expect.stringContaining('--untraced'));
    });

    it('only logs it at debug level when TurboSnap was not requested', async () => {
      const input = contextWith(['**/preview.*']);

      await traceChangedFiles(input);

      expect(input.log.warn).not.toHaveBeenCalled();
      const debugWarnings = vi
        .mocked(input.log.debug)
        .mock.calls.filter(([message]) => String(message).includes('preview.tsx'));
      expect(debugWarnings).toHaveLength(1);
    });
  });

  // builder-vite before 10.6.8 drops Vite's `\0` modules from the stats, which makes v2 bail on a
  // configuration mismatch. The installs are pnpm-shaped: builder-vite resolves only from the
  // framework's own directory, not from the config directory.
  describe('when v2 bails on a changed configuration', () => {
    let rootPath: string;
    let configDirectory: string;
    const viteStats = {
      modules: [{ id: 1, name: '/virtual:/@storybook/builder-vite/storybook-stories.js' }],
    };
    const webpackStats = { modules: [{ id: 1, name: './storybook-stories.js' }] };

    beforeEach(async () => {
      rootPath = await mkdtemp(path.join(tmpdir(), 'chromatic-vite-builder-'));
      configDirectory = path.join(rootPath, 'packages/ui/.storybook');
      await mkdir(configDirectory, { recursive: true });
    });
    afterEach(async () => {
      await rm(rootPath, { recursive: true, force: true });
    });

    async function installFramework(builderVersion: string) {
      const store = path.join(rootPath, 'node_modules/.pnpm/react-vite/node_modules/@storybook');
      for (const [name, version] of [
        ['react-vite', '10.6.9'],
        ['builder-vite', builderVersion],
      ]) {
        await mkdir(path.join(store, name), { recursive: true });
        await writeFile(
          path.join(store, name, 'package.json'),
          JSON.stringify({ name: `@storybook/${name}`, version })
        );
      }
      const link = path.join(rootPath, 'packages/ui/node_modules/@storybook/react-vite');
      await mkdir(path.dirname(link), { recursive: true });
      await symlink(path.join(store, 'react-vite'), link, 'dir');
    }

    async function bail(
      stats: object,
      bailReason = 'NO_ANCESTOR_CONFIGURATION_MATCH',
      {
        builder = '@storybook/react-vite',
        sourceDirectory = path.join(rootPath, 'storybook-static'),
        turboSnap = {},
      } = {}
    ) {
      vi.mocked(readStatsFile).mockResolvedValue(stats as any);
      vi.mocked(traceChangedFilesV2).mockResolvedValue({
        status: 'fallback',
        hashBased: { bailed: true, bailReason },
      });
      const input = makeInput();
      const result = await traceChangedFiles({
        ...input,
        turboSnap,
        options: {},
        sourceDir: sourceDirectory,
        storybook: { ...input.storybook, configDir: configDirectory, builder: { name: builder } },
      });
      return result.outcome;
    }

    it.each([
      ['9.1.21', '9.1.21'],
      ['10.6.7', '10.6.7'],
      ['10.6.8', undefined],
      ['10.6.7-beta.0', undefined],
      ['11.0.0-alpha.8', undefined],
      ['11.0.3', undefined],
    ])('names builder-vite %s as outdated: %s', async (builderVersion, outdated) => {
      await installFramework(builderVersion);

      expect(await bail(viteStats)).toStrictEqual({
        mechanism: 'v2',
        bailed: true,
        bailReason: 'NO_ANCESTOR_CONFIGURATION_MATCH',
        ...(outdated && { outdatedViteBuilder: outdated }),
      });
    });

    // From v19, TurboSnap is on by default, and those builds are where most users meet this bail.
    it('names it when TurboSnap is on by default', async () => {
      await installFramework('10.6.7');

      const outcome = await bail(viteStats, undefined, { turboSnap: { byDefault: true } });

      expect(outcome).toHaveProperty('outdatedViteBuilder', '10.6.7');
    });

    it('names no builder when the stats are not from builder-vite', async () => {
      await installFramework('10.6.7');

      expect(await bail(webpackStats)).not.toHaveProperty('outdatedViteBuilder');
    });

    it('names no builder for a bail the old builder cannot cause', async () => {
      await installFramework('10.6.7');

      expect(await bail(viteStats, 'NO_ANCESTORS')).not.toHaveProperty('outdatedViteBuilder');
    });

    // A prebuilt Storybook's project.json names the builder in place of the framework, and a newer
    // builder-vite hoisted elsewhere in the repository must not stand in for the framework's own.
    it("names the framework's builder-vite for a prebuilt Storybook", async () => {
      await installFramework('10.6.7');
      const hoisted = path.join(rootPath, 'node_modules/@storybook/builder-vite');
      await mkdir(hoisted, { recursive: true });
      await writeFile(
        path.join(hoisted, 'package.json'),
        JSON.stringify({ name: '@storybook/builder-vite', version: '10.6.9' })
      );
      const sourceDirectory = path.join(rootPath, 'packages/ui/storybook-static');
      await mkdir(sourceDirectory, { recursive: true });
      await writeFile(
        path.join(sourceDirectory, 'project.json'),
        JSON.stringify({
          builder: '@storybook/builder-vite',
          framework: { name: '@storybook/react-vite' },
        })
      );

      const outcome = await bail(viteStats, undefined, {
        builder: '@storybook/builder-vite',
        sourceDirectory,
      });

      expect(outcome).toHaveProperty('outdatedViteBuilder', '10.6.7');
    });
  });
});
