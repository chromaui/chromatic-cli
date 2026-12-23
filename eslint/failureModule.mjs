import { builtinRules } from 'eslint/use-at-your-own-risk';

// The failure module (node-src/failure/) decides how a run ends, and its settle.ts is the only code
// that writes a run's exit code or calls Sentry's capture functions. Each check is a core rule
// under its own name, because other blocks in eslint.config.mjs set no-restricted-syntax and
// no-restricted-properties for the same files, and each list replaces the ones before it. Each of
// the module's files stays under 400 lines, so an agent changing an exit code reads small files.

const sourceFiles = '{action-src,bin-src,node-src}/**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}';
const ignores = ['**/*.test.*', '**/__fixtures__/**', '**/*.fake.ts', 'node-src/failure/pin/**'];

// `ctx.exitCode = …`, also as `ctx['exitCode']` or `Object.assign(ctx, { exitCode })`, but not
// `process.exitCode`, an error's own `this.exitCode`, or a new object's fields. Past mistake:
// 05bcf302 found gitInfo setting `ctx.exitCode = 0`, which left `exitCodeKey` saying how an
// earlier step had ended.
const outcomeNames = ['exitCode', 'exitCodeKey', 'userError'];
const outcomeField = (key) =>
  outcomeNames
    .flatMap((name) => [`[${key}.name='${name}'][computed=false]`, `[${key}.value='${name}']`])
    .join(', ');
const notProcessOrThis = ":not([object.name='process']):not([object.type='ThisExpression'])";
const assign = "CallExpression[callee.object.name='Object'][callee.property.name='assign']";
const outcomeWrites = {
  selector: [
    `AssignmentExpression > MemberExpression.left:matches(${outcomeField('property')})${notProcessOrThis}`,
    `UpdateExpression > MemberExpression.argument:matches(${outcomeField('property')})${notProcessOrThis}`,
    `${assign}[arguments.0.type=/^(Identifier|MemberExpression)$/] > ObjectExpression:not(:first-child) > Property:matches(${outcomeField('key')})`,
  ].join(', '),
  message:
    "Only node-src/failure/settle.ts writes a run's exitCode, exitCodeKey and userError, so the three agree. Throw userFailure, environmentFailure or ourFailure (node-src/failure) from a step, or call recordBuildOutcome for how a published build ended.",
};

// node-src is also `chromatic/node`, which the Visual Tests addon runs inside Storybook, so exiting
// the process there stops the user's Storybook. Past mistake: run() exited with 253 when it found no
// package.json; that exit now lives in endRunWithoutPackageJson until run() returns 253 instead.
const exitMessage =
  "chromatic/node runs inside other programs, such as Storybook, so it never exits the process. Throw a failure from node-src/failure and let the CLI's or the Action's main set the exit code.";
const processExit = ['exit', 'exitCode'].map((property) => ({
  object: 'process',
  property,
  message: exitMessage,
}));
const processExitImports = {
  paths: ['process', 'node:process'].map((name) => ({
    name,
    importNames: ['exit', 'exitCode'],
    message: exitMessage,
  })),
};

// Every report the CLI's code makes starts in node-src/failure, so what a run reports reads in one
// module. Before the reshape, steps such as buildStorybook.ts called Sentry.captureException
// themselves, and #1742, #1838 and #1834 each changed by hand which failures reached Sentry.
// Sentry's own handlers still report an uncaught exception, and beforeSend's shouldReport still
// filters every event, wherever it starts. The three capture calls are caught by name through any
// object, so `scope.captureException` inside withScope too, and in any import, re-export or
// destructured key, renamed or quoted. A key in a variable of another name or a template, such as
// `Sentry[name]`, and `export * from '@sentry/node'` aren't caught.
const captureNames = '/^capture(Exception|Message|Event)$/';
const named = (node) => `[${node}.name=${captureNames}], [${node}.value=${captureNames}]`;
const sentryCaptures = {
  selector: [
    `MemberExpression:matches(${named('property')})`,
    `ObjectPattern > Property:matches(${named('key')})`,
    `ImportSpecifier:matches(${named('imported')})`,
    `ExportSpecifier:matches(${named('local')})`,
  ].join(', '),
  message:
    "Only node-src/failure/settle.ts and node-src/errorMonitoring.ts call Sentry's capture functions, so every report the CLI's code makes starts in one module. Throw userFailure, environmentFailure or ourFailure (node-src/failure) for a failure that ends the run, and call reportToSentry for one the run goes on after, with a fingerprint when its issue groups by something other than its stack. Sentry.setTag, setContext and withScope stay where they are; reportToSentry inside withScope's callback keeps the scope's tags.",
};

const plugins = {
  failure: {
    rules: {
      'outcome-writes': builtinRules.get('no-restricted-syntax'),
      'process-exit': builtinRules.get('no-restricted-properties'),
      'process-exit-imports': builtinRules.get('no-restricted-imports'),
      'sentry-captures': builtinRules.get('no-restricted-syntax'),
    },
  },
};

export const failureModule = [
  {
    files: [sourceFiles],
    ignores: [...ignores, 'node-src/failure/settle.ts'],
    plugins,
    rules: { 'failure/outcome-writes': ['error', outcomeWrites] },
  },
  {
    files: ['node-src/**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}'],
    ignores: [...ignores, 'node-src/failure/settle.ts'],
    plugins,
    rules: {
      'failure/process-exit': ['error', ...processExit],
      'failure/process-exit-imports': ['error', processExitImports],
    },
  },
  {
    files: ['node-src/failure/**'],
    rules: { 'max-lines': ['error', 400] },
  },
  {
    files: [sourceFiles],
    ignores: [...ignores, 'node-src/failure/settle.ts', 'node-src/errorMonitoring.ts'],
    plugins,
    rules: { 'failure/sentry-captures': ['error', sentryCaptures] },
  },
];
