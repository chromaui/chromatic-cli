// A local HTTPS proxy that requires Basic auth, for features/proxy.md. It tunnels CONNECT requests
// that carry the expected Proxy-Authorization, answers 407 to the rest, and prints one line per
// request: `CONNECT <host:port> auth=ok|rejected`. It never prints the credentials.
// With `--reset-first <host>`, it accepts the first authorized tunnel to that host and then resets
// it, logged as `auth=ok reset`, so exactly one request fails with a real ECONNRESET.
// With STALL_HOST set, the first tunnel to that host in which the client sends 4 kB, past the TLS
// handshake, stops passing anything back and prints `stalled <host:port>`. The request still reaches
// the host, like a connection that dies before the response arrives.
// Usage: [STALL_HOST=<hostname>] node auth-proxy.mjs <port> <user> <password> [--reset-first <host>]
import { createServer } from 'node:http';
import { connect } from 'node:net';

const [port, user, password, flag, resetHost] = process.argv.slice(2);
if (!port || !user || !password || (flag && (flag !== '--reset-first' || !resetHost))) {
  console.error('usage: node auth-proxy.mjs <port> <user> <password> [--reset-first <host>]');
  process.exit(2);
}
const stallHost = process.env.STALL_HOST;
let stalled = false;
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
    if (hostname !== stallHost || stalled) return;
    let sent = head.length;
    // Every matching tunnel watches until one crosses 4 kB, so a short one doesn't use up the stall.
    const stall = (chunk) => {
      sent += chunk.length;
      if (!stalled && sent < 4096) return;
      client.off('data', stall);
      if (stalled) return;
      stalled = true;
      upstream.unpipe(client);
      console.log(`stalled ${request.url}`);
    };
    client.on('data', stall);
  });
  upstream.on('error', () => client.destroy());
  client.on('error', () => upstream.destroy());
});

server.listen(Number(port), '127.0.0.1', () => console.log(`listening on 127.0.0.1:${port}`));
