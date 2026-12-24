import chalk from 'chalk';
import { describe, expect, it } from 'vitest';

import { buildModule, CSF_GLOB, getContext, statsPath } from './__fixtures__/storyFilesContext';
import { getDependentStoryFiles } from './getDependentStoryFiles';

describe('getDependentStoryFiles', () => {
  it('does not bail on changed external Storybook config file', async () => {
    const changedFiles = ['src/foo.stories.js', 'path/to/other-storybook/.storybook/file.js'];
    const modules = [
      {
        id: './src/foo.stories.js',
        name: './src/foo.stories.js',
        reasons: [{ moduleName: CSF_GLOB }],
      },
      {
        id: CSF_GLOB,
        name: CSF_GLOB,
        reasons: [{ moduleName: './.storybook/generated-stories-entry.js' }],
      },
    ];
    const ctx = getContext();
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result.turboSnap.bailReason).toBeUndefined();
    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: {
        './src/foo.stories.js': ['src/foo.stories.js'],
      },
    });
  });

  it('bails on changed preview.js file', async () => {
    const changedFiles = ['src/foo.stories.js', 'path/to/storybook-config/preview.js'];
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
    expect(ctx.log.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        chalk`Found a Storybook config change in {bold path/to/storybook-config/preview.js}`
      )
    );
  });

  it('bails on a changed config dir file that the preview config imports', async () => {
    const changedFiles = ['path/to/storybook-config/decorator.js'];
    const modules = [
      buildModule(
        './path/to/storybook-config/decorator.js',
        './path/to/storybook-config/preview.js'
      ),
      buildModule(
        './path/to/storybook-config/preview.js',
        './path/to/storybook-config/generated-stories-entry.js'
      ),
      buildModule(CSF_GLOB, './path/to/storybook-config/generated-stories-entry.js'),
    ];
    const ctx = getContext({ configDir: 'path/to/storybook-config' });
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result.status).toBe('bailed');
    expect(result.turboSnap.bailReason).toEqual({
      changedStorybookFiles: ['path/to/storybook-config/preview.js'],
      bailSubreason: 'importsOfPreviewConfig',
    });
    expect(result.turboSnap.bailPath).toEqual([
      'path/to/storybook-config/decorator.js',
      'path/to/storybook-config/preview.js',
    ]);
    expect(ctx.log.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        chalk`This was triggered by a change to {bold path/to/storybook-config/decorator.js}, which is imported by {bold path/to/storybook-config/preview.js}`
      )
    );
  });

  it('traces the full import chain when a deeply nested dependency of a config file changes', async () => {
    const changedFiles = ['src/theme.js'];
    const modules = [
      {
        id: './src/theme.js',
        name: './src/theme.js',
        reasons: [{ moduleName: './src/tokens.js' }],
      },
      {
        id: './src/tokens.js',
        name: './src/tokens.js',
        reasons: [{ moduleName: './path/to/storybook-config/preview.js' }],
      },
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
      bailSubreason: 'importsOfPreviewConfig',
    });
    expect(result.turboSnap.bailPath).toEqual([
      'src/theme.js',
      'src/tokens.js',
      'path/to/storybook-config/preview.js',
    ]);
    expect(ctx.log.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        chalk`This was triggered by a change to {bold src/theme.js}, which is imported by {bold path/to/storybook-config/preview.js}`
      )
    );
    // The full import chain is rendered, including the intermediate file (src/tokens.js).
    expect(ctx.log.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        chalk`{dim →} {bold src/theme.js}\n{dim →} {bold src/tokens.js}\n{dim →} {bold path/to/storybook-config/preview.js}`
      )
    );
  });

  // The changed file reaches a story too, so tracing must not stop at recapturing that story.
  it.each([
    [['./src/decorators.js', './src/Button.stories.js']],
    [['./src/Button.stories.js', './src/decorators.js']],
  ])(
    'bails on a file imported by both preview.js and a story (importers %j)',
    async (importers) => {
      const changedFiles = ['src/theme.js'];
      const modules = [
        buildModule('./src/theme.js', ...importers),
        buildModule('./src/decorators.js', './.storybook/preview.js'),
        buildModule('./.storybook/preview.js', './.storybook/generated-stories-entry.js'),
        buildModule('./src/Button.stories.js', CSF_GLOB),
        buildModule(CSF_GLOB, './.storybook/generated-stories-entry.js'),
      ];
      const ctx = getContext({ configDir: '.storybook' });
      const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
      expect(result.status).toBe('bailed');
      expect(result.turboSnap.bailReason).toEqual({
        changedStorybookFiles: ['.storybook/preview.js'],
        bailSubreason: 'importsOfPreviewConfig',
      });
      expect(result.turboSnap.bailPath).toEqual([
        'src/theme.js',
        'src/decorators.js',
        '.storybook/preview.js',
      ]);
    }
  );

  it.each([
    ['main.mts', 'mainConfig'],
    ['preview.ts', 'previewConfig'],
    ['preview-head.html', 'previewHead'],
    ['preview-body.html', 'previewBody'],
  ])('reports which allowlisted config file %s changed', async (fileName, bailSubreason) => {
    const changedFiles = [`path/to/storybook-config/${fileName}`];
    const modules = [
      buildModule('./src/foo.stories.js', CSF_GLOB),
      buildModule(CSF_GLOB, './path/to/storybook-config/generated-stories-entry.js'),
    ];
    const ctx = getContext({ configDir: 'path/to/storybook-config' });
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result.turboSnap.bailReason).toEqual({
      changedStorybookFiles: changedFiles,
      bailSubreason,
    });
  });

  it('reports a change concatenated into the preview config as an import of it', async () => {
    const changedFiles = ['src/theme.ts'];
    const modules = [
      {
        id: './path/to/storybook-config/preview.ts',
        name: './path/to/storybook-config/preview.ts + 1 modules',
        modules: [{ name: './path/to/storybook-config/preview.ts' }, { name: './src/theme.ts' }],
        reasons: [{ moduleName: './path/to/storybook-config/generated-stories-entry.js' }],
      },
      buildModule(CSF_GLOB, './path/to/storybook-config/generated-stories-entry.js'),
    ];
    const ctx = getContext({ configDir: 'path/to/storybook-config' });
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result.turboSnap.bailReason).toMatchObject({ bailSubreason: 'importsOfPreviewConfig' });
  });

  it('bails on a changed config dir file concatenated into the preview config', async () => {
    const changedFiles = ['path/to/storybook-config/decorator.js'];
    const modules = [
      {
        id: './path/to/storybook-config/preview.js',
        name: './path/to/storybook-config/preview.js + 1 modules',
        modules: [
          { name: './path/to/storybook-config/preview.js' },
          { name: './path/to/storybook-config/decorator.js' },
        ],
        reasons: [],
      },
      buildModule(CSF_GLOB, './path/to/storybook-config/generated-stories-entry.js'),
    ];
    const ctx = getContext({ configDir: 'path/to/storybook-config' });
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result.status).toBe('bailed');
    expect(result.turboSnap.bailReason).toEqual({
      changedStorybookFiles: [
        'path/to/storybook-config/preview.js',
        'path/to/storybook-config/decorator.js',
      ],
      bailSubreason: 'importsOfPreviewConfig',
    });
  });

  it('bails on changed static file', async () => {
    const changedFiles = ['src/foo.stories.js', 'path/to/statics/image.png'];
    const modules = [
      {
        id: './src/foo.stories.js',
        name: './src/foo.stories.js',
        reasons: [{ moduleName: CSF_GLOB }],
      },
      {
        id: CSF_GLOB,
        name: CSF_GLOB,
        reasons: [{ moduleName: './.storybook/generated-stories-entry.js' }],
      },
    ];
    const ctx = getContext({ staticDirs: ['path/to/statics'] });
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result.status).toBe('bailed');
    expect(result.turboSnap.bailReason).toEqual({
      changedStaticFiles: ['path/to/statics/image.png'],
    });
    expect(ctx.log.warn).toHaveBeenCalledWith(
      expect.stringContaining(chalk`Found a static file change in {bold path/to/statics/image.png}`)
    );
  });

  // A static asset nested under the Storybook config dir (e.g. an MSW
  // auto-generated `mockServiceWorker.js`) must be categorized by its
  // staticDir membership, not by its `.storybook/` prefix.
  it('bails on changed static file nested inside Storybook config dir', async () => {
    const changedFiles = ['src/foo.stories.js', '.storybook/static/foo.js'];
    const modules = [
      {
        id: './src/foo.stories.js',
        name: './src/foo.stories.js',
        reasons: [{ moduleName: CSF_GLOB }],
      },
      {
        id: CSF_GLOB,
        name: CSF_GLOB,
        reasons: [{ moduleName: './.storybook/generated-stories-entry.js' }],
      },
    ];
    const ctx = getContext({ staticDirs: ['.storybook/static'] });
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result.status).toBe('bailed');
    expect(result.turboSnap.bailReason).toEqual({
      changedStaticFiles: ['.storybook/static/foo.js'],
    });
    expect(ctx.log.warn).toHaveBeenCalledWith(
      expect.stringContaining(chalk`Found a static file change in {bold .storybook/static/foo.js}`)
    );
  });

  it('bails on a changed config dir file webpack concatenated with the preview config into the config entry', async () => {
    const changedFiles = ['.storybook/decorator.ts'];
    const modules = [
      {
        id: './storybook-config-entry.js',
        name: './storybook-config-entry.js + 2 modules',
        modules: [
          { name: './storybook-config-entry.js' },
          { name: './.storybook/preview.ts' },
          { name: './.storybook/decorator.ts' },
        ],
        reasons: [],
      },
      buildModule('./src/foo.stories.js', CSF_GLOB),
      buildModule(CSF_GLOB, './storybook-stories.js'),
    ];
    const ctx = getContext();
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result.status).toBe('bailed');
    expect(result.turboSnap.bailReason).toEqual({
      changedStorybookFiles: [
        'storybook-config-entry.js',
        '.storybook/preview.ts',
        '.storybook/decorator.ts',
      ],
      bailSubreason: 'importsOfPreviewConfig',
    });
  });

  it('bails on a changed config dir file the config entry loads directly, like a preview annotation', async () => {
    const changedFiles = ['.storybook/annotations.ts'];
    const modules = [
      buildModule('./.storybook/preview.ts', './storybook-config-entry.js'),
      buildModule('./.storybook/annotations.ts', './storybook-config-entry.js'),
      buildModule('./src/foo.stories.js', CSF_GLOB),
      buildModule(CSF_GLOB, './storybook-stories.js'),
    ];
    const result = await getDependentStoryFiles(getContext(), { modules }, statsPath, changedFiles);
    expect(result.turboSnap.bailReason).toEqual({
      changedStorybookFiles: ['.storybook/annotations.ts'],
      bailSubreason: 'importsOfPreviewConfig',
    });
  });

  it('bails on a changed config dir file a preview entry loads, like Storybook 6 config entries', async () => {
    const changedFiles = ['.storybook/decorators.js'];
    const modules = [
      buildModule(
        './.storybook/decorators.js',
        './.storybook/decorators.js-generated-config-entry.js'
      ),
      buildModule('./.storybook/decorators.js-generated-config-entry.js'),
      buildModule('./src/foo.stories.js', CSF_GLOB),
      buildModule(CSF_GLOB, './.storybook/generated-stories-entry.js'),
    ];
    const result = await getDependentStoryFiles(getContext(), { modules }, statsPath, changedFiles);
    expect(result.turboSnap.bailReason).toEqual({
      changedStorybookFiles: ['.storybook/decorators.js-generated-config-entry.js'],
      bailSubreason: 'importsOfPreviewConfig',
    });
  });

  it('bails on a changed preview annotation webpack concatenated into the config entry without the preview config', async () => {
    const changedFiles = ['.storybook/annotations.ts'];
    const modules = [
      {
        id: './storybook-config-entry.js',
        name: './storybook-config-entry.js + 2 modules',
        modules: [
          { name: './storybook-config-entry.js' },
          { name: './.storybook/annotations.ts' },
          { name: './storybook-stories.js' },
        ],
        reasons: [],
      },
      // A story imports the preview config, so webpack keeps it out of the config entry.
      buildModule(
        './.storybook/preview.ts',
        './src/foo.stories.js',
        './storybook-config-entry.js + 2 modules'
      ),
      buildModule('./src/foo.stories.js', CSF_GLOB),
      buildModule(CSF_GLOB, './storybook-stories.js'),
    ];
    const result = await getDependentStoryFiles(getContext(), { modules }, statsPath, changedFiles);
    expect(result.status).toBe('bailed');
    expect(result.turboSnap.bailReason).toMatchObject({ bailSubreason: 'importsOfPreviewConfig' });
  });

  it('does not bail on an unimported file inside .storybook when no staticDirs are configured', async () => {
    const changedFiles = ['src/foo.stories.js', '.storybook/static/foo.js'];
    const modules = [
      buildModule('./src/foo.stories.js', CSF_GLOB),
      buildModule(CSF_GLOB, './.storybook/generated-stories-entry.js'),
    ];
    const ctx = getContext();
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result.turboSnap.bailReason).toBeUndefined();
    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: { './src/foo.stories.js': ['src/foo.stories.js'] },
    });
  });
});
