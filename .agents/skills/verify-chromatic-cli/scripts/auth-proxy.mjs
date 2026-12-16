// A local HTTPS proxy that requires Basic auth, for features/proxy.md. It tunnels CONNECT requests
// that carry the expected Proxy-Authorization, answers 407 to the rest, and prints one line per
// request: `CONNECT <host:port> auth=ok|rejected`. It never prints the credentials.
// With `--reset-first <host>`, it accepts the first authorized tunnel to that host and then resets
// it, logged as `auth=ok reset`, so exactly one request fails with a real ECONNRESET.
// Usage: node auth-proxy.mjs <port> <user> <password> [--reset-first <host>]
import { createServer } from 'node:http';
import { connect } from 'node:net';

const [port, user, password, flag, resetHost] = process.argv.slice(2);
if (!port || !user || !password || (flag && (flag !== '--reset-first' || !resetHost))) {
  console.error('usage: node auth-proxy.mjs <port> <user> <password> [--reset-first <host>]');
  process.exit(2);
}
const expected = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
let resetPending = !!resetHost;

const server = createServer((request, response) => {
  console.log(`${request.method} ${request.url} refused: only CONNECT is proxied`);
  response.writeHead(405).end();
});

server.on('connect', (request, client, head) => {
  if (request.headers['proxy-authorization'] !== expected) {
    console.log(`CONNECT ${request.url} auth=rejected`);
    client.end(
      'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="verify"\r\n\r\n'
    );
    return;
  }
  const { hostname, port: targetPort } = new URL(`http://${request.url}`);
  const reset = resetPending && hostname === resetHost;
  console.log(`CONNECT ${request.url} auth=ok${reset ? ' reset' : ''}`);
  if (reset) {
    resetPending = false;
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    client.resetAndDestroy();
    return;
  }
  const upstream = connect(Number(targetPort) || 443, hostname, () => {
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    upstream.write(head);
    upstream.pipe(client);
    client.pipe(upstream);
  });
  upstream.on('error', () => client.destroy());
  client.on('error', () => upstream.destroy());
});

server.listen(Number(port), '127.0.0.1', () => console.log(`listening on 127.0.0.1:${port}`));
