import { builtinRules } from 'eslint/use-at-your-own-risk';

// Only the git module runs git, so every git command the CLI, doctor, init and the Action run gets
// the same environment, timeout and errors. Tests and fixtures still make repositories with git.
// Both checks are core rules under their own names, because each config block's
// no-restricted-syntax and no-restricted-imports lists replace the ones before them for the same
// files.

const message =
  "Run git through the git module (node-src/git/index.ts), which gives every command LANG=C, the build's gitTimeout and the same failure handling. Add a function there if none fits.";

const files = ['{action-src,bin-src,node-src}/**/*.{js,ts}'];
const ignores = ['node-src/git/**', '**/*.test.*', '**/__fixtures__/**', '**/*.fake.ts'];

// A call that starts a process, through child_process, execa or runCommand from
// node-src/lib/shell, with git as its command: `'git'`, a string or template literal that starts
// with `git `, or an argv array that starts with `'git'`. execa's tagged templates and a configured
// `execa({ ... })('git', ...)` count too.
const spawn = '/^(exec|execFile|spawn|fork|execa|execaCommand|runCommand)(Sync)?$/';
const spawnCall = [
  `CallExpression:matches([callee.name=${spawn}], [callee.property.name=${spawn}])`,
  `CallExpression:matches([callee.callee.name=${spawn}], [callee.callee.property.name=${spawn}])`,
];
const gitCommand = String.raw`/^git(\s|$)/`;
const gitSpawn = {
  selector: [
    ...spawnCall.flatMap((call) => [
      `${call}[arguments.0.value=${gitCommand}]`,
      `${call}[arguments.0.quasis.0.value.raw=${gitCommand}]`,
      `${call}[arguments.0.elements.0.value='git']`,
      `${call}[arguments.0.expression.elements.0.value='git']`,
    ]),
    String.raw`TaggedTemplateExpression:matches([tag.name=/^(\$|execa)$/], [tag.callee.name=/^(\$|execa)$/])[quasi.quasis.0.value.raw=${gitCommand}]`,
  ].join(', '),
  message,
};

// Files that start other processes themselves: package managers, React Native builds, and
// runCommand. Anywhere else, an aliased or promisified child_process call could start git without
// the selector above seeing a call it knows. Types and execa's error class and command parser
// start nothing, so any file may import them.
const processOwners = [
  'node-src/lib/shell/**',
  'node-src/lib/react-native/**',
  'bin-src/setup/init.ts',
  'bin-src/setup/install.ts',
];
const processImports = {
  paths: [
    { name: 'child_process' },
    { name: 'node:child_process' },
    { name: 'execa', allowImportNames: ['ExecaError', 'parseCommandString'] },
  ].map((path) => ({
    ...path,
    allowTypeImports: true,
    message: `${message} For any other command, use runCommand from node-src/lib/shell/shell.ts.`,
  })),
};

const plugins = {
  chromatic: {
    rules: {
      'git-through-module': builtinRules.get('no-restricted-syntax'),
      'process-imports': builtinRules.get('no-restricted-imports'),
    },
  },
};

export const gitThroughModule = [
  { files, ignores, plugins, rules: { 'chromatic/git-through-module': ['error', gitSpawn] } },
  {
    files,
    ignores: [...ignores, ...processOwners],
    plugins,
    rules: { 'chromatic/process-imports': ['error', processImports] },
  },
];
