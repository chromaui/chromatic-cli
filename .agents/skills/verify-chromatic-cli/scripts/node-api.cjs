// node-api.cjs <node.cjs> <record.json> [flags=<json>] [options=<json>] [argv=<json>]
// Run by `control-chromatic run --node`. Calls run() from a built chromatic/node bundle the way the Visual
// Tests addon does, with the flags, options and argv given as JSON, and writes what a caller receives to
// <record.json>: the code run() returns, its whole output, and every experimental_onTaskError call.
const { writeFileSync } = require('node:fs');

const [bundle, recordPath, ...inputs] = process.argv.slice(2);
const input = {};
for (const arg of inputs) {
  const [, name, json] = /^(flags|options|argv)=(.*)$/s.exec(arg) ?? [];
  // These messages leave the value out: a drive's arguments can hold a token.
  if (!name) {
    console.error('node-api: expected flags=<json>, options=<json> or argv=<json>');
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

const record = {
  returned: false,
  threw: undefined,
  code: undefined,
  output: undefined,
  onTaskError: [],
};
// Also on process.exit, which run() calls itself (253) when there is no package.json.
process.on('exit', () => writeFileSync(recordPath, `${JSON.stringify(record, undefined, 2)}\n`));

const describe = (error) => ({
  name: error?.name,
  message: error?.message,
  exitCode: error?.exitCode,
  userError: error?.userError,
});

const { run } = require(bundle);
run({
  ...(input.argv && { argv: input.argv }),
  ...(input.flags && { flags: input.flags }),
  options: {
    ...input.options,
    experimental_onTaskError: (ctx, { formattedError, originalError }) => {
      record.onTaskError.push({
        task: ctx.task,
        userError: ctx.userError,
        exitCode: ctx.exitCode,
        originalError: [originalError].flat().map(describe),
        formattedError,
      });
    },
  },
}).then(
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
