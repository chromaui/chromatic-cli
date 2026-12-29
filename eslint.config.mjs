import eslint from '@eslint/js';
import comments from '@eslint-community/eslint-plugin-eslint-comments/configs';
import jsdoc from 'eslint-plugin-jsdoc';
import prettier from 'eslint-plugin-prettier';
import security from 'eslint-plugin-security';
import simpleImportSort from 'eslint-plugin-simple-import-sort';
import sortClassMembers from 'eslint-plugin-sort-class-members';
import unicorn from 'eslint-plugin-unicorn';
import globals from 'globals';
import tseslint from 'typescript-eslint';

import { deepModuleRules, testedThroughIndex } from './eslint/deepModules.mjs';
import { doubleCasts } from './eslint/doubleCast.mjs';
import { failureModule } from './eslint/failureModule.mjs';
import { gitThroughModule } from './eslint/gitThroughModule.mjs';
import { lintDirectiveChecks, sizeRules } from './eslint/lintDirectives.mjs';
import {
  branchMatchingImports,
  branchMatchingOutsideOptions,
  optionsModule,
} from './eslint/optionsModule.mjs';
import { testRules } from './eslint/testRules.mjs';

// Matches `false` or `[]` at the property `value`, also behind `as` or `satisfies`.
const falseOrEmpty = (value) =>
  [value, `${value}.expression`]
    .flatMap((v) => [`[${v}.raw='false']`, `[${v}.type='ArrayExpression'][${v}.elements.length=0]`])
    .join(', ');
const promiseCatch = "CallExpression[callee.property.name='catch'] > :function";
// A git failure turned into `false` or `[]` looks like a real answer, such as "no such commit" or
// "nothing changed", so callers act on it. Let the error throw, or, for a detail a build can go
// without, wrap its getter in `orUndefined` (node-src/git/repository.ts), which logs the failure and
// returns `undefined`, so the getter's return type says it can be missing. A return counts only when
// the catch itself returns it, not a callback inside the catch.
const swallowedGitFailure = {
  selector: [
    `CatchClause ReturnStatement:matches(${falseOrEmpty('argument')}):not(CatchClause :function ReturnStatement)`,
    `${promiseCatch} ReturnStatement:matches(${falseOrEmpty('argument')}):not(${promiseCatch} :function ReturnStatement)`,
    `${promiseCatch.replace(':function', 'ArrowFunctionExpression')}:matches(${falseOrEmpty('body')})`,
  ].join(', '),
  message:
    "Don't turn a git failure into `false` or `[]`, which callers can't tell from a real answer. Let it throw, or, for a detail a build can go without, wrap its getter in `orUndefined` from node-src/git/repository.ts, which logs the failure and returns `undefined`. A deliberate exception disables this rule on its line and says why.",
};

// Builds, init and doctor must agree on which project token wins, so only these two files read the
// variable: getEnvironment.ts for builds and projectToken.ts for init and doctor.
const projectTokenRead = {
  selector: [
    "MemberExpression[object.object.name='process'][object.property.name='env']:matches([property.name='CHROMATIC_PROJECT_TOKEN'], [property.value='CHROMATIC_PROJECT_TOKEN'])",
    "VariableDeclarator[init.object.name='process'][init.property.name='env'] > ObjectPattern > Property[key.name='CHROMATIC_PROJECT_TOKEN']",
  ].join(', '),
  message:
    "Resolve the token with resolveOptions (node-src/options), passing projectEnvironment (node-src/lib/projectToken.ts) as its env, so --project-token, the config file and the project's .env rank the way a build ranks them.",
};

// doctor and init decide in one file, canAsk.ts, whether they may stop for a question, so a flag
// that promises no questions can't be missed in one of them.
// process.stdin, process['stdin'], or a stdin imported from node:process or destructured from process.
const isStdin = (path) =>
  `:matches([${path}.name='stdin'], [${path}.property.name='stdin'], [${path}.property.value='stdin'])`;
const askDecision = {
  selector: [
    `MemberExpression:matches([property.name='isTTY'], [property.value='isTTY'])${isStdin('object')}`,
    `VariableDeclarator${isStdin('init')} > ObjectPattern > Property[key.name='isTTY']`,
  ].join(', '),
  message:
    "Decide whether doctor may ask with doctorCanAsk(), and init with canAsk(), from bin-src/setup/canAsk.ts: doctor asks by the build's interactive rule, which rules out CI, --ci, --debug and --no-interactive, and both rule out --yes.",
};

// Deep modules: folders under node-src/ that code outside imports only through their index.ts, and
// that don't import the code above them (see eslint/deepModules.mjs). A module's reshape adds its
// folder here in the PR that creates it.
const deepModules = ['failure', 'git', 'options'];

// "Something is there" isn't "a file is there". These are in each no-restricted-syntax list for
// CLI code, because a later config block's list replaces an earlier one's instead of adding to it.
const pathKindChecks = [
  {
    selector:
      "CallExpression[callee.name='existsSync'], CallExpression[callee.property.name='existsSync']",
    message:
      'existsSync is true for a folder where you expect a file, and for a file where you expect a folder. Use isFile() or isDirectory() from node-src/lib/pathKind.ts. Where anything at the path counts, such as before a write, disable this line and say why.',
  },
  {
    selector: "Property[key.name='throwIfNoEntry']",
    message:
      'statSync still throws ENOTDIR and ELOOP with throwIfNoEntry: false. Use isFile() or isDirectory() from node-src/lib/pathKind.ts, which return false for them.',
  },
];

export default [
  { languageOptions: { globals: { ...globals.browser, ...globals.node } } },
  {
    ignores: [
      '**/node_modules/*',
      'dist/**',
      'action/**',
      'bin/**',
      '.storybook/**',
      'storybook-static/**',
      'storybook-out/**',
      'coverage/**',
      'smoke-tests/**',
      'e2e/fixtures/**',
      // Agent tooling, not CLI code. .claude/skills links to .agents/skills, .claude/worktrees
      // holds whole checkouts of this repository, and .amp holds an Amp orb's scratch files.
      '.agents/**',
      '.amp/**',
      '.claude/**',
      // Fixtures: mixed-format Storybook configs, and empty files that tests need only to exist.
      'node-src/__mocks__/{storybookMainConfig,storybookBaseDir}/**',
    ],
  },
  // eslint core + overrides
  eslint.configs.recommended,
  {
    rules: {
      // check cyclomatic complexity
      complexity: ['error', 10],
      // use strict equality checks when reasonable
      eqeqeq: ['error', 'smart'],
      // require switch cases to have a default
      'default-case': ['error'],
      // max nesting depth
      'max-depth': ['error', 4],
      // max lines per file
      'max-lines': ['error', 500],
      // max statements per function
      'max-statements': ['error', 30],
      // no dialog creating methods (alert, confirm, prompt)
      'no-alert': 'error',
      // prefer function declarations over variable expressions
      'func-style': ['error', 'declaration', { allowArrowFunctions: true }],
    },
  },
  // lint comments
  comments.recommended,
  ...lintDirectiveChecks,
  {
    files: ['**/*.js', '**/*.ts', '**/*.jsx', '**/*.tsx'],
    rules: {
      '@eslint-community/eslint-comments/disable-enable-pair': ['error', { allowWholeFile: true }],
      // Split a source file or function that hits a size rule instead of disabling the rule.
      '@eslint-community/eslint-comments/no-restricted-disable': ['error', ...sizeRules],
    },
  },
  // This file was already past 500 lines. It may not grow past 1000; split it before then.
  { files: ['node-src/types.ts'], rules: { 'max-lines': ['error', 1000] } },
  // Each file of the git module holds one area, so an agent that greps a function reads one small
  // file. git.ts grew to 996 lines before the module was split.
  { files: ['node-src/git/**'], rules: { 'max-lines': ['error', 400] } },
  // lint typescript
  ...tseslint.configs.strict,
  ...tseslint.configs.stylistic,
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      parserOptions: {
        project: true,
        tsConfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // TODO: make this an error when we have time to deal with it
      '@typescript-eslint/no-explicit-any': 'off',
      //   '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-floating-promises': 'error',
      // See "Rules and checks" in AGENTS.md. Existing hits are recorded in eslint-suppressions.json.
      '@typescript-eslint/no-unnecessary-condition': 'error',
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
    },
  },
  {
    files: ['**/*.test.ts'],
    languageOptions: {
      parserOptions: {
        project: true,
        tsConfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'off',
    },
  },
  // allow underscore variables to be unused
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          args: 'all',
          argsIgnorePattern: '^_',
          caughtErrors: 'all',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          ignoreRestSiblings: true,
        },
      ],
      '@typescript-eslint/no-empty-function': ['error', { allow: ['arrowFunctions'] }],
    },
  },
  // additional lints from unicorn
  unicorn.configs['flat/recommended'],
  {
    rules: {
      'unicorn/filename-case': [
        'error',
        {
          case: 'camelCase',
          ignore: [
            // Allow capitalization in initialisms
            String.raw`^.*DNS.*\.[jt]s$`,
            String.raw`^.*CSF.*\.[jt]s$`,
            String.raw`^.*TTY.*\.[jt]s$`,
            String.raw`^.*CI.*\.[jt]s$`,
            String.raw`^.*E2E.*\.[jt]s$`,
          ],
        },
      ],
      // Chromatic uses err as our catch convention.
      // This is baked into pino transforms as well.
      'unicorn/prevent-abbreviations': [
        'error',
        {
          allowList: {
            err: true,
            props: true,
            ctx: true,
            str: true,
            args: true,
            docsUrl: true,
            fn: true,
            pkg: true,
          },
          ignore: [/.*e2e.*/, /\w+[Dd]ocs\w*/],
        },
      ],
      'unicorn/catch-error-name': [
        'error',
        {
          ignore: ['err'],
        },
      ],
      'unicorn/switch-case-braces': 'off',
      'unicorn/no-process-exit': 'off',
      'unicorn/prefer-node-protocol': 'off', // This will error our Webpack build
    },
  },
  // prefer TS to complain when we miss an arg vs. sending an intentional undefined
  {
    files: ['**/*.ts'],
    rules: {
      'unicorn/no-useless-undefined': 'off',
    },
  },
  {
    files: ['node-src/ui/**'],
    rules: {
      'unicorn/no-anonymous-default-export': 'off',
    },
  },
  // security related lints
  security.configs.recommended,
  {
    files: ['**/*.js', '**/*.ts'],
    rules: {
      'security/detect-non-literal-fs-filename': 'off',
      'security/detect-object-injection': 'off',
      'security/detect-unsafe-regex': 'off',
    },
  },
  // run prettier and expose problems as linting errors
  // NOTE: This does slow down eslint (about 25% slower)
  // If this becomes problematic, we can discuss removing it
  {
    plugins: {
      prettier: prettier,
    },
    rules: {
      ...prettier.configs.recommended.rules,
    },
  },
  // lint jsdoc
  {
    files: ['**/*.js', '**/*.ts'],
    plugins: { jsdoc },
    // `@internal` takes free text: the reason it is exported (see jsdoc/match-description below).
    settings: { jsdoc: { structuredTags: { internal: { name: 'text' } } } },
    rules: {
      ...jsdoc.configs['flat/recommended-typescript'].rules,
      'jsdoc/require-jsdoc': [
        'error',
        {
          publicOnly: true,
          require: { ClassDeclaration: true, FunctionDeclaration: true },
          enableFixer: false,
        },
      ],
      'jsdoc/require-returns': ['warn', { enableFixer: true }],
      'jsdoc/sort-tags': ['error', { tagSequence: [{ tags: ['param'] }, { tags: ['returns'] }] }],
      'jsdoc/tag-lines': ['error', 'any', { startLines: 1 }],
      // knip --production skips `@internal` exports, so a tag needs its reason after it, such as
      // `@internal Exported only for its unit tests, which ...`. Only that tag is checked here.
      'jsdoc/match-description': [
        'error',
        {
          contexts: ['any'],
          mainDescription: false,
          tags: {
            internal: {
              match: String.raw`/\S/u`,
              message: 'Say after `@internal` why this is exported (see knip in AGENTS.md).',
            },
          },
        },
      ],
      // This rule requires `@internal` to be empty, the opposite of match-description above.
      'jsdoc/empty-tags': 'off',
    },
  },
  // Only the public API must have docs; eslint/jsdocPublicApi.test.mjs keeps this list current.
  {
    ignores: ['node-src/{index,share,lib/getConfiguration,lib/log}.ts', 'isChromatic.{d.ts,js}'],
    rules: Object.fromEntries(
      ['jsdoc', 'param', 'returns', 'yields'].map((rule) => [`jsdoc/require-${rule}`, 'off'])
    ),
  },
  // sort your imports
  {
    plugins: {
      'simple-import-sort': simpleImportSort,
    },
    rules: {
      'simple-import-sort/imports': 'error',
      'simple-import-sort/exports': 'error',
      // disable built-in import/order rule
      'import/order': 'off',
    },
  },
  // sort class members
  {
    plugins: { 'sort-class-members': sortClassMembers },
    rules: {
      'sort-class-members/sort-class-members': [
        2,
        {
          order: [
            '[static-properties]',
            '[static-methods]',
            '[properties]',
            '[conventional-private-properties]',
            'constructor',
            '[methods]',
          ],
          accessorPairPositioning: 'getThenSet',
        },
      ],
    },
  },
  // exceptions for files stuck in CJS for now
  {
    files: ['**/*.cjs'],
    rules: {
      //   'unicorn/prefer-module': 'off',
      '@typescript-eslint/no-var-requires': 'off',
    },
  },
  {
    files: ['**/*.{js,mjs,cjs,ts,tsx}'],
    ignores: ['**/*.test.*', 'node-src/lib/projectToken.ts', 'node-src/lib/getEnvironment.ts'],
    rules: { 'no-restricted-syntax': ['error', projectTokenRead] },
  },
  // CLI code checks what is at a path with pathKind.ts. TurboSnap 2.0 does it through ProjectFiles
  // (see its block below).
  {
    files: ['{action-src,bin-src,node-src}/**/*.{js,ts}'],
    ignores: [
      '**/*.test.*',
      '**/__fixtures__/**',
      'node-src/lib/pathKind.ts',
      'node-src/lib/turbosnap/v2/**',
    ],
    rules: { 'no-restricted-syntax': ['error', projectTokenRead, ...pathKindChecks] },
  },
  // The two files that read the project token keep only the path checks.
  {
    files: ['node-src/lib/projectToken.ts', 'node-src/lib/getEnvironment.ts'],
    rules: { 'no-restricted-syntax': ['error', ...pathKindChecks] },
  },
  {
    files: ['node-src/git/**/*.ts'],
    ignores: ['**/*.test.ts', '**/*.fake.ts'],
    rules: {
      'no-restricted-syntax': ['error', projectTokenRead, swallowedGitFailure, ...pathKindChecks],
    },
  },
  // Imports into a module name its index.ts, and lower code doesn't import higher code.
  ...deepModuleRules(deepModules, testedThroughIndex),
  // Only the git module runs git.
  ...gitThroughModule,
  // Code passes a module's function real values instead of casting through unknown or any.
  ...doubleCasts,
  // Each block replaces no-restricted-syntax for its files, so the bin-src/*.ts block below repeats
  // these selectors.
  {
    files: ['bin-src/**/*.{js,ts}'],
    ignores: ['bin-src/**/*.test.*', 'bin-src/setup/canAsk.ts'],
    rules: { 'no-restricted-syntax': ['error', projectTokenRead, askDecision, ...pathKindChecks] },
  },
  // Subcommands throw, and bin-src/register.js is the only place their failures are handled.
  // main.ts sets the main command's exit code from the build result.
  {
    files: ['bin-src/*.ts'],
    ignores: ['bin-src/main.ts', 'bin-src/*.test.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        ...['exit', 'exitCode'].map((property) => ({
          object: 'process',
          property,
          message:
            'Throw an Error instead: bin-src/register.js prints only its message and exits 1. Throw a SubcommandFailure for another exit code.',
        })),
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.object.name='console'][callee.property.name='error']",
          message:
            'Throw an Error instead: bin-src/register.js prints only its message, so error objects (env vars, headers) never reach CI logs.',
        },
        projectTokenRead,
        askDecision,
        ...pathKindChecks,
      ],
    },
  },
  // Only node-src/options/ matches a branch against an option's glob. It comes before the
  // TurboSnap 2.0 block, which repeats its patterns because it sets the same rule.
  ...branchMatchingOutsideOptions,
  // TurboSnap 2.0 reads and writes project files through ProjectFiles, so tests can use the fake
  // and the rules about what the project means live in one place.
  {
    files: ['node-src/lib/turbosnap/v2/**/*.ts'],
    ignores: [
      'node-src/lib/turbosnap/v2/projectFiles.ts',
      'node-src/lib/turbosnap/v2/**/*.test.ts',
      'node-src/lib/turbosnap/v2/__fixtures__/**',
    ],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: ['fs', 'node:fs', 'fs/promises', 'node:fs/promises', 'fs-extra', 'jsonfile'].map(
            (name) => ({
              name,
              allowTypeImports: true,
              message:
                'Read and write files through the ProjectFiles passed in (node-src/lib/turbosnap/v2/projectFiles.ts). Add a method there if it lacks one, and to projectFiles.fake.ts for tests.',
            })
          ),
          patterns: branchMatchingImports,
        },
      ],
    },
  },
  // exceptions for test files and support
  {
    files: ['**/*.test.*'],
    rules: {
      'max-lines': 'warn',
      '@eslint-community/eslint-comments/no-restricted-disable': 'off',
      'jsdoc/require-jsdoc': 'off',
      'unicorn/no-null': 'off', // GraphQL returns `null` when there is no value
      'no-restricted-syntax': [
        'error',
        ...[
          // `trace` and `trim-stats` are package.json scripts that also run dist/bin.cjs.
          String.raw`Literal[value=/yarn (run )?(chromatic|trace|trim-stats)\b|dist\/bin/]`,
          String.raw`TemplateElement[value.raw=/yarn (run )?(chromatic|trace|trim-stats)\b|dist\/bin/]`,
          String.raw`CallExpression:matches([callee.name=/^(exec|execFile|spawn|execa)(Sync)?$/], [callee.property.name=/^(exec|execFile|spawn|execa)(Sync)?$/])[arguments.0.value='yarn']`,
        ].map((selector) => ({
          selector,
          message:
            'Call the command in-process (for example `main()` from bin-src/trace.ts). Spawning `yarn chromatic` runs dist/bin.cjs, which is missing on a fresh checkout and stale after a source change.',
        })),
      ],
    },
  },
  // Tests that can't fail: no assertion, an assertion on a constant, `.skip` or `.only`, or a mock
  // of the module under test.
  ...testRules,
  // The option registry reads no files, and its files stay small, tests included, so this comes
  // after the test exceptions.
  ...optionsModule,
  // Only settle.ts writes a run's exit code, and node-src never exits the process.
  ...failureModule,
];
