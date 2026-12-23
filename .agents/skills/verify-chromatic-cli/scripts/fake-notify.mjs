// A local stand-in for the notify service, for features/notify.md. The CLI connects to it when
// CHROMATIC_NOTIFY_SERVICE_URL=ws://127.0.0.1:<port> is set; the index, S3 and polling stay real.
// It prints one JSON line per event with a timestamp, and never prints request headers.
// Modes:
//   bad-message  sends `not json`, then {"inProgressCount":4242,"status":"IN_PROGRESS"} every 100 ms
//                while the socket is open. The CLI shows that count as progress if it still reads
//                the socket after giving up on it.
//   refuse       answers the upgrade with `401 Unauthorized` and keeps the connection open, so only
//                the client can end it.
//   complete     sends one progress message, then a completion message after 1 s, as the real
//                service does when the build finishes.
// Usage: node fake-notify.mjs <port> <bad-message|refuse|complete>
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';

const [port, mode] = process.argv.slice(2);
if (!port || !['bad-message', 'refuse', 'complete'].includes(mode)) {
  console.error('usage: node fake-notify.mjs <port> <bad-message|refuse|complete>');
  process.exit(2);
}

const log = (event, details = {}) =>
  console.log(JSON.stringify({ time: new Date().toISOString(), event, ...details }));

const server = createServer();
const sockets = new WebSocketServer({ noServer: true });

server.on('upgrade', (request, socket, head) => {
  log('upgrade', { path: request.url });
  if (mode === 'refuse') {
    socket.on('end', () => log('client-ended'));
    socket.on('close', () => log('closed'));
    socket.write('HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n');
    log('sent-401');
    return;
  }
  sockets.handleUpgrade(request, socket, head, (ws) => {
    let timer;
    ws.on('close', (code, reason) => {
      clearInterval(timer);
      log('closed', { code, reason: reason.toString() });
    });
    if (mode === 'bad-message') {
      ws.send('not json');
      log('sent-bad-message');
      let late = 0;
      timer = setInterval(() => {
        if (ws.readyState !== ws.OPEN) return;
        ws.send(JSON.stringify({ inProgressCount: 4242, status: 'IN_PROGRESS' }));
        log('sent-late-progress', { count: ++late });
      }, 100);
    } else {
      ws.send(JSON.stringify({ inProgressCount: 1, status: 'IN_PROGRESS' }));
      log('sent-progress');
      timer = setTimeout(() => {
        ws.send(JSON.stringify({ completedAt: Date.now(), inProgressCount: 0, status: 'PASSED' }));
        log('sent-complete');
      }, 1000);
    }
  });
});

server.listen(Number(port), '127.0.0.1', () => log('listening', { port: Number(port), mode }));
