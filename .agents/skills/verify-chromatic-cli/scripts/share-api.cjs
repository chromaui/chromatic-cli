// share-api.cjs <node.cjs> <record.json> [fail=<file>] [abort=<file>] [reserve=error] [confirm=error] [callback=throw]
//   [logFile=<path>]
// Run by `control-chromatic run --share`. Calls share() from a built chromatic/node bundle the way the Visual Tests
// addon does, against a local fake index (/api) and S3 bucket (/s3) on 127.0.0.1, so it needs no user token and
// nothing leaves the machine. share() builds the Storybook in the working directory with its build-storybook script.
// Writes what the caller received, what the fake servers saw, and the checks below to <record.json>.
//   fail=<file>     S3 answers 403 to the upload of <file>, its path in the built Storybook, such as iframe.html.
//   abort=<file>    S3 holds the upload of <file> open and the caller aborts share() through its abortSignal.
//   reserve=error   the index refuses to reserve a share.
//   confirm=error   the index refuses to confirm the share's status.
//   callback=throw  pass no onError, so share() rejects instead of resolving.
//   logFile=<path>  pass share() this log file, relative to the working directory.
// Exit codes: 0 when share() resolved, 1 when it rejected, 2 for a bad argument, and 3 when share() settled but the
// drive proves nothing: a request broke the fakes' wire contract, or a fail= or abort= path matched no upload.
const http = require('node:http');
const { writeFileSync } = require('node:fs');

const USER_TOKEN = 'share-api-user-token';
const SHARE_ID = 'share-1';
const KEY_PREFIX = `shares/${SHARE_ID}/`;
const VALUES = {
  reserve: /^error$/,
  confirm: /^error$/,
  callback: /^throw$/,
  fail: /^\S+$/,
  abort: /^\S+$/,
  logFile: /^\S+$/,
};

const [bundle, recordPath, ...inputs] = process.argv.slice(2);
const input = {};
for (const arg of inputs) {
  const [, name, value] = /^([a-zA-Z]+)=(.*)$/s.exec(arg) ?? [];
  if (!VALUES[name] || name in input || !VALUES[name].test(value)) {
    console.error(
      `share-api: unknown, repeated or invalid argument ${JSON.stringify(arg)}; see share-api.cjs`
    );
    process.exit(2);
  }
  input[name] = value;
}

// share() reads the user token only from its options. Drop the drive's other credentials, so no error or log the
// CLI writes can print them, and its proxy settings, so requests to the fakes never go through a proxy.
for (const name of Object.keys(process.env)) {
  if (/^CHROMATIC_(PROJECT_TOKEN|APP_CODE)$|^(https?|all)_proxy$/i.test(name))
    delete process.env[name];
}

const record = {
  returned: false,
  result: undefined,
  // The error share() rejected with, or passed to onError.
  error: undefined,
  onUrl: [],
  onProgress: [],
  // In order: what the fakes saw (reserve, upload-start and upload-end per file, confirm) and the caller's
  // onUrl and onError calls.
  events: [],
  confirmStatus: [],
  checks: {},
};
process.on('exit', () => writeFileSync(recordPath, `${JSON.stringify(record, undefined, 2)}\n`));

const describe = (error) =>
  error && {
    name: error.name,
    message: error.message,
    cause: error.cause?.message ?? error.cause,
    // Listr attached `context` to errors it rethrew; record whether one is there, never its value.
    ownKeys: Object.keys(error).sort(),
  };

const violations = [];
const violate = (res, message) => {
  violations.push(message);
  record.events.push(`contract-violation ${message}`);
  res.writeHead(400).end(message);
};

const controller = new AbortController();

const handleUpload = (req, res, body, slot) => {
  const reject = (message) => {
    record.events[slot] = 'upload-rejected';
    return violate(res, message);
  };
  const field = (name) => new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)\\r\\n`).exec(body)?.[1];
  const key = field('key');
  if (field('bucket') !== 'fake') return reject('S3 form without the target formFields');
  if (!key?.startsWith(KEY_PREFIX)) return reject(`S3 key outside the share: ${key}`);
  if (!/name="file"; filename="/.test(body)) return reject(`S3 form without a file part: ${key}`);
  // The file's path in the Storybook, without the share's key prefix, such as assets/main.js.
  const file = key.slice(KEY_PREFIX.length);
  // Fill in the slot taken when the request arrived, so a slow body can't hide an early start.
  record.events[slot] = `upload-start ${file}`;
  if (input.abort === file) {
    controller.abort(new Error('share-api: aborted by the caller'));
    return; // Hold the request open; the abort ends it from the client side.
  }
  // A short delay, so an index.html started before the other files finished shows up in `events`.
  setTimeout(() => {
    record.events.push(`upload-end ${file}`);
    if (input.fail === file) return res.writeHead(403).end('denied');
    res.writeHead(204).end();
  }, 50);
};

const handleApi = (req, res, body) => {
  const json = (payload) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(payload));
  };
  if (req.headers.authorization !== `Bearer ${USER_TOKEN}`)
    return violate(res, 'index request without the user token');
  let query, variables;
  try {
    ({ query, variables } = JSON.parse(body));
  } catch {
    return violate(res, 'index request that is not JSON');
  }
  if (/mutation UploadShareMutation\b/.test(query)) {
    record.events.push('reserve');
    if (input.reserve) return json({ errors: [{ message: 'share-api: no share' }] });
    const { port } = server.address();
    return json({
      data: {
        uploadStorybookShare: {
          shareId: SHARE_ID,
          shareUrl: `https://share.example.invalid/${SHARE_ID}`,
          target: {
            formAction: `http://127.0.0.1:${port}/s3`,
            formFields: { bucket: 'fake' },
            keyPrefix: KEY_PREFIX.slice(0, -1),
          },
        },
      },
    });
  }
  if (/mutation ConfirmShare\b/.test(query)) {
    const { shareId, status } = variables ?? {};
    if (shareId !== SHARE_ID) return violate(res, `confirm for another share: ${shareId}`);
    if (!['complete', 'error', 'cancelled'].includes(status))
      return violate(res, `confirm with status ${status}`);
    record.events.push(`confirm ${status}`);
    record.confirmStatus.push(status);
    if (input.confirm) return json({ errors: [{ message: 'share-api: no confirm' }] });
    return json({ data: { confirmStorybookShare: { shareId, status, daysToExpire: 7 } } });
  }
  violate(res, `unknown index operation: ${String(query).slice(0, 60)}`);
};

const server = http.createServer((req, res) => {
  let body = '';
  // An upload starts when its request arrives; its file is known only once the form is read.
  const slot = req.url === '/s3' ? record.events.push('upload-start ?') - 1 : -1;
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    if (req.method !== 'POST') return violate(res, `${req.method} ${req.url}`);
    if (req.url === '/s3') return handleUpload(req, res, body, slot);
    if (req.url === '/api') return handleApi(req, res, body);
    violate(res, `POST to ${req.url}`);
  });
});

// Walk the events in order: index.html must start only once every other upload that started has ended, and no
// other upload may start after it.
const indexOrder = (events) => {
  const open = new Map();
  let indexStarted = false;
  for (const event of events) {
    const [, kind, file] = /^upload-(start|end) (.+)$/.exec(event) ?? [];
    if (!kind) continue;
    if (file === 'index.html') {
      if (kind === 'start' && !indexStarted) {
        const pending = [...open].filter(([, count]) => count > 0).map(([name]) => name);
        if (pending.length > 0) return `started while ${pending.join(', ')} was still uploading`;
        indexStarted = true;
      }
      continue;
    }
    if (indexStarted && kind === 'start') return `started before ${file}`;
    open.set(file, (open.get(file) ?? 0) + (kind === 'start' ? 1 : -1));
  }
  return indexStarted ? 'started after every other upload ended' : 'never started';
};

const check = () => {
  const { events } = record;
  const firstUpload = events.findIndex((event) => event.startsWith('upload-start '));
  const onUrl = events.indexOf('onUrl');
  const fired = (file) => events.includes(`upload-start ${file}`);
  record.checks = {
    indexHtml: indexOrder(events),
    onUrlBeforeUploads: onUrl === -1 ? null : firstUpload === -1 || onUrl < firstUpload,
    contractViolations: violations,
    unmatchedModes: ['fail', 'abort']
      .filter((mode) => input[mode] && !fired(input[mode]))
      .map((mode) => `${mode}=${input[mode]}`),
  };
};

server.listen(0, '127.0.0.1', async () => {
  process.env.CHROMATIC_INDEX_URL = `http://127.0.0.1:${server.address().port}`;
  try {
    const { share } = require(bundle);
    record.result = await share({
      userToken: USER_TOKEN,
      ...(input.logFile && { logFile: input.logFile }),
      abortSignal: controller.signal,
      onUrl: (url) => {
        record.events.push('onUrl');
        record.onUrl.push(url);
      },
      onProgress: (progress, total) => record.onProgress.push([progress, total]),
      ...(input.callback !== 'throw' && {
        onError: (error) => {
          record.events.push('onError');
          record.error = describe(error);
        },
      }),
    });
    record.returned = true;
  } catch (error) {
    record.error = describe(error);
    // Never the raw error: Listr attached the run's context, options and environment included.
    console.error('share-api: share() rejected', record.error);
    process.exitCode = 1;
  }
  check();
  if (record.checks.contractViolations.length > 0 || record.checks.unmatchedModes.length > 0)
    process.exitCode = 3;
  server.closeAllConnections();
  server.close();
});
