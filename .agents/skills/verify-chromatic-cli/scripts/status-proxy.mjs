// A local stand-in for the index that forwards every request to the real one and rewrites one
// answer: the completed build's `status` in the snapshot step's `SnapshotBuildQuery`. The status
// to report is the first path segment, so pointing the CLI at
// `CHROMATIC_INDEX_URL=http://127.0.0.1:<port>/FAILED` makes a build that really passed finish as
// FAILED. Chromatic can't be made to fail or cancel a build on demand, so this is how
// features/publish-build.md reaches those results. It prints one line per rewrite with the build
// number and both statuses, and never prints headers or tokens.
// Usage: [STATUS_PROXY_UPSTREAM=https://index.chromatic.com] node status-proxy.mjs <port>
import { createServer } from 'node:http';

const [port] = process.argv.slice(2);
if (!port) {
  console.error('usage: node status-proxy.mjs <port>');
  process.exit(2);
}
const upstreamUrl = process.env.STATUS_PROXY_UPSTREAM || 'https://index.chromatic.com';

createServer(async (request, response) => {
  try {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const match = request.url.match(/^\/([A-Z_]+)(\/.*)$/);
    if (!match) {
      response.writeHead(404).end();
      return;
    }
    const [, status, path] = match;
    const headers = { ...request.headers, 'accept-encoding': 'identity' };
    delete headers.host;
    delete headers['content-length'];
    delete headers.connection;
    const upstream = await fetch(`${upstreamUrl}${path}`, {
      method: request.method,
      headers,
      body: body.length > 0 ? body : undefined,
      // Covers reading the body too, so a stalled index can't hold the CLI's request open.
      signal: AbortSignal.timeout(60_000),
    });
    let text = await upstream.text();
    // Only a successful answer can hold a build; an error page passes through as it came.
    if (upstream.ok && body.toString().includes('query SnapshotBuildQuery')) {
      const data = JSON.parse(text);
      const build = data.data?.app?.build;
      if (build?.completedAt) {
        const { number } = JSON.parse(body).variables ?? {};
        console.log(JSON.stringify({ number, actualStatus: build.status, reportedStatus: status }));
        build.status = status;
        text = JSON.stringify(data);
      }
    }
    response.writeHead(upstream.status, {
      'content-type': upstream.headers.get('content-type') || 'application/json',
    });
    response.end(text);
  } catch (error) {
    console.error(`upstream request failed: ${error.name}`);
    response.writeHead(502).end('Upstream unavailable');
  }
}).listen(Number(port), '127.0.0.1', () => console.log(`listening on 127.0.0.1:${port}`));
