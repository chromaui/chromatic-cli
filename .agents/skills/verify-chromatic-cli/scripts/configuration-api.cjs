// configuration-api.cjs <node.cjs> <record.json> [configFile=<path>]
// Run by `control-chromatic run --configuration`. Calls getConfiguration() from a built chromatic/node bundle the
// way the Visual Tests addon does, from the working directory, with no argument or with the config file path given.
// Writes what a caller receives to <record.json>: the object it resolves with, or the error it rejects with.
// `keys` lists the object's own keys, because JSON drops a key whose value is undefined and that key still exists.
const { writeFileSync } = require('node:fs');

const [bundle, recordPath, ...inputs] = process.argv.slice(2);
let configFile;
for (const arg of inputs) {
  const [, path] = /^configFile=(.*)$/s.exec(arg) ?? [];
  if (path === undefined) {
    console.error('configuration-api: expected configFile=<path>');
    process.exit(2);
  }
  if (configFile !== undefined) {
    console.error('configuration-api: configFile= given twice');
    process.exit(2);
  }
  configFile = path;
}

const record = { returned: false, result: undefined, keys: undefined, threw: undefined };
const finish = (code) => {
  writeFileSync(recordPath, `${JSON.stringify(record, undefined, 2)}\n`);
  process.exit(code);
};

const { getConfiguration } = require(bundle);
getConfiguration(...(configFile === undefined ? [] : [configFile])).then(
  (result) => {
    // A config file can hold the project token, which the helper's redaction misses unless it's also in the env.
    const redacted = 'projectToken' in result ? { ...result, projectToken: 'REDACTED' } : result;
    Object.assign(record, { returned: true, result: redacted, keys: Object.keys(result) });
    finish(0);
  },
  (error) => {
    record.threw = { name: error?.name, message: error?.message };
    finish(1);
  }
);
