// node-api.cjs <node.cjs> <record.json> [flags=<json>] [options=<json>] [argv=<json>] [context=<json>] [globs=<json>]
// Run by `control-chromatic run --node`. Calls run() from a built chromatic/node bundle the way the Visual
// Tests addon does, with the flags, options and argv given as JSON, and writes what a caller receives to
// <record.json>: the code run() returns, its whole output, every experimental_onTaskError call, and for each
// experimental_onTaskStart and experimental_onTaskComplete call the context's runtime and what its
// git.matchesBranch answers for each of the globs (an array of branch globs, true or false).
// With context=<json>, it calls the exported runAll() instead, with an initial context built as run() builds
// one plus the given fields on top, and records the exit code runAll() left on that context.
const { writeFileSync } = require('node:fs');

const [bundle, recordPath, ...inputs] = process.argv.slice(2);
const input = {};
for (const arg of inputs) {
  const [, name, json] = /^(flags|options|argv|context|globs)=(.*)$/s.exec(arg) ?? [];
  // These messages leave the value out: a drive's arguments can hold a token.
  if (!name) {
    console.error(
      'node-api: expected flags=<json>, options=<json>, argv=<json>, context=<json> or globs=<json>'
    );
    process.exit(2);
  }
  if (name in input) {
    console.error(`node-api: ${name}= given twice`);
    process.exit(2);
  }
  try {
    input[name] = JSON.parse(json);
  } catch {
    console.error(`node-api: ${name}= is not valid JSON`);
    process.exit(2);
  }
}

// runAll() takes a context, not argv, and node.cjs exports no argument parser to build one from it.
if (input.context && input.argv) {
  console.error('node-api: context= calls runAll(), which takes no argv=; pass flags= instead');
  process.exit(2);
}

const record = {
  entry: input.context ? 'runAll' : 'run',
  returned: false,
  threw: undefined,
  code: undefined,
  output: undefined,
  onTaskError: [],
  onTask: [],
};
// Also on process.exit, which run() called itself (253) with no package.json before CAP-6316.
process.on('exit', () => writeFileSync(recordPath, `${JSON.stringify(record, undefined, 2)}\n`));

const describe = (error) => ({
  name: error?.name,
  message: error?.message,
  // A TaskFailure carries exitCode and userError. Its exitCodeKey and fault stay inside
  // node-src/failure, so both read undefined here; a value means the module leaked them.
  exitCode: error?.exitCode,
  userError: error?.userError,
  exitCodeKey: error?.exitCodeKey,
  fault: error?.fault,
});

// The context a callback gets is the one the addon reads, so record what it holds for the branch.
const onTask = (callback) => (ctx) => {
  const { matchesBranch } = ctx.git ?? {};
  record.onTask.push({
    callback,
    task: ctx.task,
    // A copy, since a later step changes the same object and the record is written at exit.
    runtime: ctx.runtime && { ...ctx.runtime },
    matchesBranch: typeof matchesBranch,
    ...(typeof matchesBranch === 'function' &&
      input.globs && { matches: input.globs.map((glob) => [glob, matchesBranch(glob)]) }),
  });
};

const options = {
  ...input.options,
  experimental_onTaskStart: onTask('start'),
  experimental_onTaskComplete: onTask('complete'),
  experimental_onTaskError: (ctx, { formattedError, originalError }) => {
    record.onTaskError.push({
      task: ctx.task,
      userError: ctx.userError,
      exitCode: ctx.exitCode,
      originalError: [originalError].flat().map(describe),
      formattedError,
    });
  },
};

const { run, runAll, createLogger } = require(bundle);

// node.cjs exports nothing that builds runAll()'s environment, package.json and package info, so take the
// initial context run() builds: two incompatible flags make run() reject the options, whatever the token, and
// hand that context to experimental_onTaskError before any build starts.
async function callRunAll() {
  let initial;
  await run({
    flags: { interactive: false, skipUpdateCheck: true, buildScriptName: 'x', buildCommand: 'x' },
    options: {
      log: createLogger({}, { logLevel: 'silent' }),
      experimental_onTaskError: (ctx) => (initial ??= ctx),
    },
  });
  if (!initial)
    throw new Error('node-api: run() handed experimental_onTaskError no initial context');
  const flags = input.flags ?? {};
  const ctx = {
    argv: [],
    flags,
    help: initial.help,
    pkg: initial.pkg,
    packagePath: initial.packagePath,
    packageJson: initial.packageJson,
    env: initial.env,
    sessionId: initial.sessionId,
    extraOptions: options,
    log: createLogger(flags, options),
    ...input.context,
  };
  await runAll(ctx);
  return { code: ctx.exitCode };
}

(input.context
  ? callRunAll()
  : run({
      ...(input.argv && { argv: input.argv }),
      ...(input.flags && { flags: input.flags }),
      options,
    })
).then(
  (output) => {
    Object.assign(record, { returned: true, code: output.code, output });
    // Leave no open socket or timer to hold the drive open, as the Storybook process holding the addon would.
    process.exit(0);
  },
  (error) => {
    record.threw = describe(error);
    console.error(error);
    process.exit(1);
  }
);
