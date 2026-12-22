// The option registry (node-src/options/) resolves the values it's given and never reads the
// disk, so doctor and a build can't disagree about what a file says. Past mistake: getOptions read
// package.json's scripts and exited with 252 when it had none. Each of its files stays under 400
// lines, as the git module's do, so an agent that greps an option reads one small file; tests too,
// so eslint.config.mjs spreads these after its test exceptions, which make max-lines a warning.
// @typescript-eslint/no-restricted-imports is its own rule, so deepModules.mjs's core
// no-restricted-imports patterns still apply to these files.

const message =
  "node-src/options/ never reads files or package.json: the caller passes in what they hold. Read the user's Storybook project, package.json scripts included, in node-src/storybook/, and the config file with getConfiguration before calling resolveOptions.";

const reading = [
  'fs',
  'node:fs',
  'fs/promises',
  'node:fs/promises',
  'fs-extra',
  'fs-extra/esm',
  'jsonfile',
];

export const optionsModule = [
  {
    files: ['node-src/options/**'],
    rules: { 'max-lines': ['error', 400] },
  },
  {
    files: ['node-src/options/**/*.{ts,mts,cts,js,mjs,cjs}'],
    ignores: ['node-src/options/**/*.test.ts', 'node-src/options/pins/**'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [...reading, 'read-package-up'].map((name) => ({
            name,
            allowTypeImports: true,
            message,
          })),
          patterns: [
            {
              // Relative or through the @cli/* alias, with or without an extension or /index.
              regex: String.raw`((^@cli|/lib)/(readNearestPackageJson|getConfiguration|pathKind)|/storybook(/index)?)(\.[cm]?[jt]s)?$|package\.json$`,
              allowTypeImports: true,
              message,
            },
          ],
        },
      ],
    },
  },
];
