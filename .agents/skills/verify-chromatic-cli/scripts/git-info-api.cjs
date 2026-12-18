// git-info-api.cjs <node.cjs> <record.json> [options=<json>]
// Run by `control-chromatic run --git-info`. Calls getGitInfo() from a built chromatic/node bundle the way the
// Visual Tests addon does, with only a logger, or with the options given as JSON, such as {"gitTimeout":50}.
// Writes what a caller receives to <record.json>: the GitInfo it resolves with or the error it rejects with,
// and every line the logger got, with its level.
const { writeFileSync } = require('node:fs');

const [bundle, recordPath, ...inputs] = process.argv.slice(2);
let options;
for (const arg of inputs) {
  const [, json] = /^options=(.*)$/s.exec(arg) ?? [];
  if (json === undefined) {
    console.error('git-info-api: expected options=<json>');
    process.exit(2);
  }
  if (options !== undefined) {
    console.error('git-info-api: options= given twice');
    process.exit(2);
  }
  try {
    options = JSON.parse(json);
  } catch {
    console.error('git-info-api: options= is not valid JSON');
    process.exit(2);
  }
}

const record = { returned: false, result: undefined, threw: undefined, log: [] };
const describe = (error) => `${error.name}: ${error.message}`;
const text = (value) => {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return describe(value);
  return JSON.stringify(value, (_, inner) => (inner instanceof Error ? describe(inner) : inner));
};
const log = Object.fromEntries(
  ['error', 'warn', 'info', 'log', 'debug'].map((level) => [
    level,
    (...args) => record.log.push({ level, message: args.map(text).join(' ') }),
  ])
);

const finish = (code) => {
  writeFileSync(recordPath, `${JSON.stringify(record, undefined, 2)}\n`);
  process.exit(code);
};

const { getGitInfo } = require(bundle);
getGitInfo({ log, ...(options !== undefined && { options }) }).then(
  (result) => {
    Object.assign(record, { returned: true, result });
    finish(0);
  },
  (error) => {
    record.threw = { name: error?.name, message: error?.message };
    finish(1);
  }
);
