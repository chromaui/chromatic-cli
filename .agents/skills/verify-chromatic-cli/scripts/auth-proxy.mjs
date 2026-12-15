// A local HTTPS proxy that requires Basic auth, for features/proxy.md. It tunnels CONNECT requests
// that carry the expected Proxy-Authorization, answers 407 to the rest, and prints one line per
// request: `CONNECT <host:port> auth=ok|rejected`. It never prints the credentials.
// With STALL_HOST set, the first tunnel to that host stops passing anything back once the client has
// sent 4 kB, past the TLS handshake, and prints `stalled <host:port>`. The request still reaches the
// host, like a connection that dies before the response arrives.
// Usage: [STALL_HOST=<hostname>] node auth-proxy.mjs <port> <user> <password>
import { createServer } from 'node:http';
import { connect } from 'node:net';

const [port, user, password] = process.argv.slice(2);
if (!port || !user || !password) {
  console.error('usage: node auth-proxy.mjs <port> <user> <password>');
  process.exit(2);
}
const stallHost = process.env.STALL_HOST;
let stalled = false;
const expected = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;

const server = createServer((request, response) => {
  console.log(`${request.method} ${request.url} refused: only CONNECT is proxied`);
  response.writeHead(405).end();
});

server.on('connect', (request, client, head) => {
  const ok = request.headers['proxy-authorization'] === expected;
  console.log(`CONNECT ${request.url} auth=${ok ? 'ok' : 'rejected'}`);
  if (!ok) {
    client.end(
      'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="verify"\r\n\r\n'
    );
    return;
  }
  const { hostname, port: targetPort } = new URL(`http://${request.url}`);
  const upstream = connect(Number(targetPort) || 443, hostname, () => {
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    upstream.write(head);
    upstream.pipe(client);
    client.pipe(upstream);
    if (hostname !== stallHost || stalled) return;
    stalled = true;
    let sent = head.length;
    const stall = (chunk) => {
      sent += chunk.length;
      if (sent < 4096) return;
      upstream.unpipe(client);
      client.off('data', stall);
      console.log(`stalled ${request.url}`);
    };
    client.on('data', stall);
  });
  upstream.on('error', () => client.destroy());
  client.on('error', () => upstream.destroy());
});

server.listen(Number(port), '127.0.0.1', () => console.log(`listening on 127.0.0.1:${port}`));
