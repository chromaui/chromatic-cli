// A stand-in index that answers every request with the HTTP status its URL's first path segment names (500 when
// it names none), and appends one line per request to <log file>: `<epoch ms> <status> <operation name>`, the name
// of the GraphQL query or mutation the CLI sent. It truncates the log when it starts. For features/node-api.md.
// Usage: node status-index.mjs <port> <log file>
import { appendFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';

const [port, logFile] = process.argv.slice(2);
if (!port || !logFile) {
  console.error('usage: node status-index.mjs <port> <log file>');
  process.exit(2);
}
writeFileSync(logFile, '');

const server = createServer((request, response) => {
  let body = '';
  request.on('data', (chunk) => (body += chunk));
  request.on('end', () => {
    const status = Number(request.url.split('/')[1]) || 500;
    let operation = 'unknown';
    try {
      operation = /(?:query|mutation)\s+(\w+)/.exec(JSON.parse(body).query)?.[1] ?? 'anonymous';
    } catch {}
    appendFileSync(logFile, `${Date.now()} ${status} ${operation}\n`);
    response.writeHead(status).end();
  });
});
// Port 0 picks a free one; the line names the port it got.
server.listen(Number(port), '127.0.0.1', () =>
  console.log(`listening on 127.0.0.1:${server.address().port}`)
);
