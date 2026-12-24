import { describe, expect, it } from 'vitest';

import { buildModule, CSF_GLOB, getContext, statsPath } from './__fixtures__/storyFilesContext';
import { getDependentStoryFiles } from './getDependentStoryFiles';

describe('getDependentStoryFiles', () => {
  it.each(['mocks.json', 'manager.ts', 'manager-head.html', 'vitest.setup.ts', 'mocks/preview.ts'])(
    'does not bail on changed config dir file %s, which is off the allowlist and unimported',
    async (fileName) => {
      const changedFiles = [`path/to/storybook-config/${fileName}`];
      const modules = [
        buildModule('./src/foo.stories.js', CSF_GLOB),
        buildModule(CSF_GLOB, './path/to/storybook-config/generated-stories-entry.js'),
      ];
      const ctx = getContext({ configDir: 'path/to/storybook-config' });
      const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
      expect(result).toMatchObject({ status: 'traced', onlyStoryFiles: {} });
      expect(result.turboSnap.bailReason).toBeUndefined();
    }
  );

  it('recaptures only the story that imports a changed config dir file', async () => {
    const changedFiles = ['path/to/storybook-config/fixture.ts'];
    const modules = [
      buildModule('./path/to/storybook-config/fixture.ts', './src/foo.stories.js'),
      buildModule('./src/foo.stories.js', CSF_GLOB),
      buildModule('./src/bar.stories.js', CSF_GLOB),
      buildModule(CSF_GLOB, './path/to/storybook-config/generated-stories-entry.js'),
    ];
    const ctx = getContext({ configDir: 'path/to/storybook-config' });
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result.turboSnap.bailReason).toBeUndefined();
    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: { './src/foo.stories.js': ['src/foo.stories.js'] },
    });
    expect(Object.keys((result as any).onlyStoryFiles)).toEqual(['./src/foo.stories.js']);
  });

  it('never treats a config dir module as a CSF glob, while tracing stories kept there', async () => {
    const configGlob = String.raw`./path/to/storybook-config sync ^\.\/.*\.stories\.js$`;
    const modules = [
      buildModule(
        './path/to/storybook-config/register.js',
        './path/to/storybook-config/generated-stories-entry.js'
      ),
      buildModule('./path/to/storybook-config/Intro.stories.js', configGlob),
      buildModule(configGlob, './path/to/storybook-config/generated-stories-entry.js'),
    ];
    const ctx = getContext({ configDir: 'path/to/storybook-config' });
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, [
      'path/to/storybook-config/Intro.stories.js',
    ]);
    expect(result.turboSnap.globs).toEqual([configGlob.replace(/^\.\//, '')]);
    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: {
        './path/to/storybook-config/Intro.stories.js': [
          'path/to/storybook-config/Intro.stories.js',
        ],
      },
    });
  });

  it.each([
    'path/to/storybook-config/README.md',
    'path/to/storybook-config/docs/guidelines.md',
    'path/to/storybook-config/notes.txt',
  ])(
    'does not bail on changed documentation file %s in the Storybook config dir',
    async (documentationFile) => {
      const changedFiles = ['src/foo.stories.js', documentationFile];
      const modules = [
        {
          id: './src/foo.stories.js',
          name: './src/foo.stories.js',
          reasons: [{ moduleName: CSF_GLOB }],
        },
        {
          id: CSF_GLOB,
          name: CSF_GLOB,
          reasons: [{ moduleName: './path/to/storybook-config/generated-stories-entry.js' }],
        },
      ];
      const ctx = getContext({ configDir: 'path/to/storybook-config' });
      const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
      expect(result.turboSnap.bailReason).toBeUndefined();
      expect(result).toMatchObject({
        status: 'traced',
        onlyStoryFiles: {
          './src/foo.stories.js': ['src/foo.stories.js'],
        },
      });
    }
  );

  it('still bails on a real config change when a documentation file changed alongside it', async () => {
    const changedFiles = [
      'path/to/storybook-config/README.md',
      'path/to/storybook-config/preview.js',
    ];
    const modules = [
      {
        id: './path/to/storybook-config/preview.js',
        name: './path/to/storybook-config/preview.js',
        reasons: [{ moduleName: './path/to/storybook-config/generated-stories-entry.js' }],
      },
      {
        id: CSF_GLOB,
        name: CSF_GLOB,
        reasons: [{ moduleName: './path/to/storybook-config/generated-stories-entry.js' }],
      },
    ];
    const ctx = getContext({ configDir: 'path/to/storybook-config' });
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result.status).toBe('bailed');
    expect(result.turboSnap.bailReason).toEqual({
      changedStorybookFiles: ['path/to/storybook-config/preview.js'],
      bailSubreason: 'previewConfig',
    });
  });

  it('bails using the resolved config dir, not the cwd-relative option', async () => {
    const changedFiles = ['packages/ui/.storybook-ci/preview.js'];
    const modules = [
      {
        id: './src/foo.stories.js',
        name: './src/foo.stories.js',
        reasons: [{ moduleName: CSF_GLOB }],
      },
      {
        id: CSF_GLOB,
        name: CSF_GLOB,
        reasons: [{ moduleName: './.storybook-ci/generated-stories-entry.js' }],
      },
    ];
    // The user runs the CLI at the repo root, so the option they typed and the directory the
    // builder's paths are relative to are written differently.
    const ctx = getContext({
      configDir: '.storybook-ci',
      storybookBaseDir: 'packages/ui',
      storybookConfigDir: 'packages/ui/.storybook-ci',
    });
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result.status).toBe('bailed');
    expect(result.turboSnap.bailReason).toEqual({
      changedStorybookFiles: ['packages/ui/.storybook-ci/preview.js'],
      bailSubreason: 'previewConfig',
    });
  });

  describe('with the config dir untraced', () => {
    const modules = [
      buildModule('./src/theme.js', './path/to/storybook-config/preview.js'),
      buildModule(
        './path/to/storybook-config/preview.js',
        './path/to/storybook-config/generated-stories-entry.js'
      ),
      buildModule('./src/foo.stories.js', CSF_GLOB),
      buildModule(CSF_GLOB, './path/to/storybook-config/generated-stories-entry.js'),
    ];
    const trace = (changedFiles: string[]) =>
      getDependentStoryFiles(
        getContext({
          configDir: 'path/to/storybook-config',
          untraced: ['path/to/storybook-config/**'],
        }),
        { modules },
        statsPath,
        changedFiles
      );

    it('does not bail on a changed preview config', async () => {
      const result = await trace(['path/to/storybook-config/preview.js']);
      expect(result).toMatchObject({
        status: 'traced',
        onlyStoryFiles: {},
        untracedFiles: [
          { filepath: 'path/to/storybook-config/preview.js', glob: 'path/to/storybook-config/**' },
        ],
      });
      expect(result.turboSnap.bailReason).toBeUndefined();
    });

    it('does not bail on a changed file only the preview config imports', async () => {
      const result = await trace(['src/theme.js']);
      expect(result.turboSnap.bailReason).toBeUndefined();
      expect(result).toMatchObject({ status: 'traced', onlyStoryFiles: {} });
    });

    it('reports other config dir files as untraced', async () => {
      const result = await trace(['path/to/storybook-config/mocks.json']);
      expect(result).toMatchObject({
        status: 'traced',
        onlyStoryFiles: {},
        untracedFiles: [
          { filepath: 'path/to/storybook-config/mocks.json', glob: 'path/to/storybook-config/**' },
        ],
      });
    });

    it('does not bail on a changed file a concatenated module holding the preview config imports', async () => {
      const entry = './path/to/storybook-config/preview.js-generated-config-entry.js + 1 modules';
      const result = await getDependentStoryFiles(
        getContext({
          configDir: 'path/to/storybook-config',
          untraced: ['path/to/storybook-config/**'],
        }),
        {
          modules: [
            buildModule('./src/theme.js', entry),
            {
              id: './path/to/storybook-config/preview.js-generated-config-entry.js',
              name: entry,
              modules: [
                { name: './path/to/storybook-config/preview.js-generated-config-entry.js' },
                { name: './path/to/storybook-config/preview.js' },
              ],
              reasons: [],
            },
            buildModule('./src/foo.stories.js', CSF_GLOB),
            buildModule(CSF_GLOB, './path/to/storybook-config/generated-stories-entry.js'),
          ],
        },
        statsPath,
        ['src/theme.js']
      );
      expect(result.turboSnap.bailReason).toBeUndefined();
    });

    // Webpack 5 names the concatenation after the config entry, outside the config directory, so
    // the glob matches only its preview member. Rsbuild names it after the preview, so the glob
    // matches the module only once its ` + N modules` suffix is stripped.
    it.each([
      ['./storybook-config-entry.js', './storybook-config-entry.js + 2 modules'],
      [
        './path/to/storybook-config/preview.js',
        './path/to/storybook-config/preview.js + 2 modules',
      ],
    ])(
      'does not bail on a changed file concatenated with the preview config into %s',
      async (id, name) => {
        const result = await getDependentStoryFiles(
          getContext({
            configDir: 'path/to/storybook-config',
            untraced: ['path/to/storybook-config/preview.js'],
          }),
          {
            modules: [
              {
                id,
                name,
                modules: [
                  { name: './storybook-config-entry.js' },
                  { name: './path/to/storybook-config/preview.js' },
                  { name: './src/theme.js' },
                ],
                reasons: [],
              },
              buildModule('./src/foo.stories.js', CSF_GLOB),
              buildModule(CSF_GLOB, './path/to/storybook-config/generated-stories-entry.js'),
            ],
          },
          statsPath,
          ['src/theme.js']
        );
        expect(result.turboSnap.bailReason).toBeUndefined();
        expect(result).toMatchObject({ status: 'traced', onlyStoryFiles: {} });
      }
    );

    it('still bails on a concatenated preview config the glob does not match', async () => {
      const result = await getDependentStoryFiles(
        getContext({
          configDir: 'path/to/storybook-config',
          untraced: ['path/to/storybook-config/mocks/**'],
        }),
        {
          modules: [
            {
              id: './storybook-config-entry.js',
              name: './storybook-config-entry.js + 2 modules',
              modules: [
                { name: './storybook-config-entry.js' },
                { name: './path/to/storybook-config/preview.js' },
                { name: './src/theme.js' },
              ],
              reasons: [],
            },
            buildModule('./src/foo.stories.js', CSF_GLOB),
            buildModule(CSF_GLOB, './path/to/storybook-config/generated-stories-entry.js'),
          ],
        },
        statsPath,
        ['src/theme.js']
      );
      expect(result.turboSnap.bailReason).toMatchObject({
        bailSubreason: 'importsOfPreviewConfig',
      });
    });
  });
});
