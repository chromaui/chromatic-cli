import { builtinRules } from 'eslint/use-at-your-own-risk';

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

// The config file is one layer of an option's value, in its own units, so code outside the module
// reads the value resolveOptions returns instead. Past mistake: #1595, where the config file's
// gitTimeout, in seconds, reached git as milliseconds. A copy of the core rule under its own name,
// as in gitThroughModule.mjs, because several blocks in eslint.config.mjs set no-restricted-syntax
// for the same files, and each list replaces the ones before it.
const configurationMessage =
  "Read the option resolveOptions (node-src/options) returns, which a build step has as ctx.options: it ranks the config file against flags, the environment and run({ options }), and converts the file's units, such as gitTimeout from seconds to milliseconds. Pass the whole configuration to resolveOptions instead of reading a key from it.";

// `x.configuration`, also as `x['configuration']` or behind `as` or `!`, but not `x[configuration]`.
const configuration = (path) =>
  [path, `${path}.expression`]
    .flatMap((p) => [
      `[${p}.computed=false][${p}.property.name='configuration']`,
      `[${p}.property.value='configuration']`,
    ])
    .join(', ');

// Reads a key of `x.configuration`, directly or by destructuring it, outside node-src/options/.
const configurationReads = {
  files: ['**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}'],
  ignores: ['node-src/options/**'],
  plugins: {
    options: { rules: { 'configuration-reads': builtinRules.get('no-restricted-syntax') } },
  },
  rules: {
    'options/configuration-reads': [
      'error',
      {
        selector: [
          `MemberExpression:matches(${configuration('object')})`,
          `VariableDeclarator:matches(${configuration('init')}) > ObjectPattern.id`,
          `AssignmentExpression:matches(${configuration('right')}) > ObjectPattern.left`,
        ].join(', '),
        message: configurationMessage,
      },
    ],
  },
};

export const optionsModule = [
  configurationReads,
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

// Branch-glob options are decided once, by decideBranchOptions, so a build step reads a boolean
// with branchOption(ctx, key) instead of matching the glob itself. Past mistake: 07459cc3 taught
// one of five readers to read exitZeroOnChanges=true as true and left the other four.
const branchMatchingMessage =
  'Branch globs are decided in one place. In a build step, call branchOption(ctx, key) (node-src/options), which reads what gitInfo decided; elsewhere, call decideBranchOptions (node-src/options) with the branch you found. A second matcher can read an option differently from the first.';

const matchesBranchImport = {
  regex: String.raw`(^|/)matchesBranch(\.[cm]?[jt]s)?$`,
  message: branchMatchingMessage,
};

/**
 * Patterns for @typescript-eslint/no-restricted-imports that keep branch matching in the module. A
 * path, relative or through an alias, with or without an extension, also catches a re-export such
 * as the one doctor kept in bin-src/setup/checks.ts. A ban on the name matchesBranch would also
 * flag every `import * as`, since the rule can't tell what a namespace import reads, so only
 * branchGlobMatcher, which the barrel exports for gitInfo, is banned by name.
 */
export const branchMatchingImports = [
  matchesBranchImport,
  {
    regex: String.raw`(^|/)options(/index)?(\.[cm]?[jt]s)?$`,
    importNames: ['branchGlobMatcher'],
    message: `${branchMatchingMessage} Only gitInfo builds Context.git.matchesBranch for chromatic/node callers.`,
  },
];

/**
 * Bans importing matchesBranch outside node-src/options/, and branchGlobMatcher outside gitInfo,
 * whose block replaces the first one. A later block that sets
 * @typescript-eslint/no-restricted-imports for some of these files replaces these there too, so it
 * repeats `branchMatchingImports` in its patterns.
 */
export const branchMatchingOutsideOptions = [
  {
    files: ['**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}'],
    ignores: ['node-src/options/**'],
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', { patterns: branchMatchingImports }],
    },
  },
  {
    files: ['node-src/tasks/gitInfo.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', { patterns: [matchesBranchImport] }],
    },
  },
];
