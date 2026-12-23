// node-api.cjs <node.cjs> <record.json> [flags=<json>] [options=<json>] [argv=<json>] [context=<json>] [globs=<json>] [wait=<ms>]
//   [abort=<ms>]
// Run by `control-chromatic run --node`. Calls run() from a built chromatic/node bundle the way the Visual
// Tests addon does, with the flags, options and argv given as JSON, and writes what a caller receives to
// <record.json>: the code run() returns, its whole output, every experimental_onTaskError call, and for each
// experimental_onTaskStart and experimental_onTaskComplete call the context's runtime and what its
// git.matchesBranch answers for each of the globs (an array of branch globs, true or false).
// With context=<json>, it calls the exported runAll() instead, with an initial context built as run() builds
// one plus the given fields on top, and records the exit code runAll() left on that context.
// With wait=<ms>, it keeps the process running that long after run() settles, as the Storybook process holding the
// addon does, so whatever the CLI still does in the background, such as a request it sends, happens before it exits.
// The record's settledAt is when run() settled, in epoch milliseconds, to compare with a request log's times.
// With abort=<ms>, it aborts experimental_abortSignal that many milliseconds after the upload step starts, as the
// addon's stop button does, and records when in abortedAt, in epoch milliseconds (null when run() settled first).
const { writeFileSync } = require('node:fs');

const [bundle, recordPath, ...inputs] = process.argv.slice(2);
const input = {};
for (const arg of inputs) {
  const [, name, json] = /^(flags|options|argv|context|globs|wait|abort)=(.*)$/s.exec(arg) ?? [];
  // These messages leave the value out: a drive's arguments can hold a token.
  if (!name) {
    console.error(
      'node-api: expected flags=<json>, options=<json>, argv=<json>, context=<json>, globs=<json>, wait=<ms> or abort=<ms>'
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

if (input.abort !== undefined && !(Number.isInteger(input.abort) && input.abort >= 0)) {
  console.error('node-api: abort= takes a whole number of milliseconds');
  process.exit(2);
}
const controller = input.abort === undefined ? undefined : new AbortController();
let abortTimer;

const record = {
  entry: input.context ? 'runAll' : 'run',
  returned: false,
  settledAt: undefined,
  abortedAt: controller ? null : undefined,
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
  if (controller && callback === 'start' && ctx.task === 'upload') {
    abortTimer = setTimeout(() => {
      record.abortedAt = Date.now();
      controller.abort(new Error('node-api: aborted by the caller'));
    }, input.abort);
  }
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
  ...(controller && { experimental_abortSignal: controller.signal }),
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

// Exit with no open socket or timer left to hold the drive open, after wait= if given.
const exit = (code) =>
  input.wait ? setTimeout(() => process.exit(code), input.wait) : process.exit(code);

(input.context
  ? callRunAll()
  : run({
      ...(input.argv && { argv: input.argv }),
      ...(input.flags && { flags: input.flags }),
      options,
    })
).then(
  (output) => {
    clearTimeout(abortTimer);
    Object.assign(record, { returned: true, settledAt: Date.now(), code: output.code, output });
    exit(0);
  },
  (error) => {
    clearTimeout(abortTimer);
    Object.assign(record, { settledAt: Date.now(), threw: describe(error) });
    console.error(error);
    exit(1);
  }
);
