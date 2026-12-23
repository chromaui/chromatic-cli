import { createHash } from 'crypto';
import { createServer } from 'http';
import type { Socket } from 'net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer } from 'ws';

import TestLogger from './testLogger';
import waitForBuildToComplete, {
  NotifyConnectionError,
  NotifyServiceAuthenticationError,
  NotifyServiceError,
  NotifyServiceMessageTimeoutError,
} from './waitForBuildToComplete';

describe('waitForBuildToComplete', () => {
  let server: WebSocketServer;
  let testUrl: string;
  let log: TestLogger;

  beforeAll(async () => {
    server = new WebSocketServer({ port: 0 });
    await new Promise<void>((resolve) => {
      server.on('listening', () => {
        testUrl = `ws://localhost:${(server.address() as any).port}`;
        resolve();
      });
    });
  });

  afterAll(() => {
    server?.close();
  });

  beforeEach(() => {
    log = new TestLogger();
    server.removeAllListeners('connection');
  });

  it('successfully connects and logs handshake success', async () => {
    server.on('connection', (ws) => {
      // Send completion message immediately so waitForBuildComplete resolves
      ws.send(
        JSON.stringify({
          completedAt: Date.now(),
          inProgressCount: 0,
          status: 'PASSED',
        })
      );
    });

    await waitForBuildToComplete({
      notifyServiceUrl: testUrl,
      buildId: 'test-build',
      log,
    });

    expect(log.entries).toContain(
      `notify service handshake successful at ${testUrl}/build/test-build`
    );
  });

  it('handles connection timeout/failure', async () => {
    const badUrl = 'ws://localhost:9999';

    await expect(
      waitForBuildToComplete({
        notifyServiceUrl: badUrl,
        buildId: 'test-build',
        log,
      })
    ).rejects.toThrow(NotifyConnectionError);
  });

  it('processes valid progress messages and calls callback', async () => {
    const progressCallback = vi.fn();
    const testMessage = {
      completedAt: undefined,
      inProgressCount: 5,
      status: 'IN_PROGRESS',
    };

    server.on('connection', (ws) => {
      ws.send(JSON.stringify(testMessage));
      setTimeout(() => {
        ws.send(
          JSON.stringify({
            completedAt: Date.now(),
            inProgressCount: 0,
            status: 'PASSED',
          })
        );
      }, 10);
    });

    await waitForBuildToComplete({
      notifyServiceUrl: testUrl,
      buildId: 'test-build',
      progressMessageCallback: progressCallback,
      log,
    });

    expect(progressCallback).toHaveBeenCalledWith(testMessage);
    expect(progressCallback).toHaveBeenCalledTimes(2); // progress + completion
  });

  it('resolves when receiving completedAt message', async () => {
    const completionTime = Date.now();

    server.on('connection', (ws) => {
      ws.send(
        JSON.stringify({
          completedAt: completionTime,
          inProgressCount: 0,
          status: 'PASSED',
        })
      );
    });

    await waitForBuildToComplete({
      notifyServiceUrl: testUrl,
      buildId: 'test-build',
      log,
    });

    expect(log.entries).toContain('notify service: build complete');
  });

  it('throws NotifyServiceError for schema validation failures', async () => {
    server.on('connection', (ws) => {
      ws.send(
        JSON.stringify({
          wrongField: 'value',
        })
      );
    });

    await expect(
      waitForBuildToComplete({
        notifyServiceUrl: testUrl,
        buildId: 'test-build',
        log,
      })
    ).rejects.toThrow(NotifyServiceError);
  });

  it('throws NotifyServiceError when progress callback throws', async () => {
    const errorCallback = vi.fn().mockImplementation(() => {
      throw new Error('Callback error');
    });

    server.on('connection', (ws) => {
      ws.send(
        JSON.stringify({
          inProgressCount: 0,
          status: 'IN_PROGRESS',
        })
      );
    });

    await expect(
      waitForBuildToComplete({
        notifyServiceUrl: testUrl,
        buildId: 'test-build',
        progressMessageCallback: errorCallback,
        log,
      })
    ).rejects.toThrow(NotifyServiceError);
  });

  it('throws NotifyServiceError on WebSocket error and hangs up', async () => {
    const httpServer = createServer();
    let serverSocket: Socket | undefined;
    const clientHungUp = new Promise<void>((resolve) => {
      httpServer.on('upgrade', (request, socket: Socket) => {
        // Accept the upgrade by hand and never answer the client's closing handshake, so only the
        // client can end the connection
        serverSocket = socket;
        // ws half-closes after a frame error either way. Writing after that resets the connection
        // only once the client has destroyed its socket.
        socket.on('end', () => {
          const timer = setInterval(() => socket.write('x'), 20);
          socket.on('close', () => {
            clearInterval(timer);
            resolve();
          });
        });
        socket.on('error', () => {});
        socket.resume();
        const accept = createHash('sha1')
          .update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
          .digest('base64');
        socket.write(
          `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`
        );
        // A text frame that isn't valid UTF-8 makes the client emit `error`
        socket.write(Buffer.from('8102fffe', 'hex'));
      });
    });

    await new Promise<void>((resolve) => {
      httpServer.listen(0, () => resolve());
    });

    const port = (httpServer.address() as any).port;

    try {
      const error = await waitForBuildToComplete({
        notifyServiceUrl: `ws://localhost:${port}`,
        buildId: 'test-build',
        log,
      }).catch((error_) => error_);

      expect(error).toBeInstanceOf(NotifyServiceError);
      expect(error.message).toBe('Notify service error occurred');
      expect(error.statusCode).toBe('WS_ERR_INVALID_UTF8');
      // Well before ws's 30s closing timeout would destroy the socket on its own
      const outcome = await Promise.race([
        clientHungUp.then(() => 'hung up'),
        new Promise((resolve) => setTimeout(() => resolve('still open'), 1000)),
      ]);
      expect(outcome).toBe('hung up');
    } finally {
      serverSocket?.destroy();
      httpServer.close();
    }
  });

  it('closes the connection and stops calling back once it rejects', async () => {
    const progressCallback = vi.fn();
    const serverCloseCode = new Promise<number>((resolve) => {
      server.on('connection', (ws) => {
        ws.on('close', (code) => resolve(code));
        ws.send('invalid json');
        ws.send(JSON.stringify({ inProgressCount: 3, status: 'IN_PROGRESS' }));
      });
    });

    await expect(
      waitForBuildToComplete({
        notifyServiceUrl: testUrl,
        buildId: 'test-build',
        progressMessageCallback: progressCallback,
        log,
      })
    ).rejects.toThrow(NotifyServiceError);

    // 1006: the client dropped the connection instead of waiting on a closing handshake
    expect(await serverCloseCode).toBe(1006);
    expect(progressCallback).not.toHaveBeenCalled();
  });

  it('throws NotifyConnectionError on code 1006', async () => {
    server.on('connection', (ws) => {
      // Terminate the connection abruptly to simulate code 1006
      ws.terminate();
    });

    await expect(
      waitForBuildToComplete({
        notifyServiceUrl: testUrl,
        buildId: 'test-build',
        log,
      })
    ).rejects.toThrow(NotifyConnectionError);
  });

  it('throws NotifyServiceError on other unexpected close codes', async () => {
    server.on('connection', (ws) => {
      // Close with abnormal code (1001 - Going Away, https://developer.mozilla.org/en-US/docs/Web/API/CloseEvent/code)
      ws.close(1001, 'Going away');
    });

    await expect(
      waitForBuildToComplete({
        notifyServiceUrl: testUrl,
        buildId: 'test-build',
        log,
      })
    ).rejects.toThrow(NotifyServiceError);
  });

  it('throws NotifyServiceMessageTimeoutError on 408 request timeout', async () => {
    server.on('connection', (ws) => {
      // Close with normal status code but 408 Request Timeout message, like the notify service
      ws.close(1000, '408 Request Timeout');
    });

    await expect(
      waitForBuildToComplete({
        notifyServiceUrl: testUrl,
        buildId: 'test-build',
        log,
      })
    ).rejects.toThrow(NotifyServiceMessageTimeoutError);
  });

  it('sends headers in WebSocket handshake', async () => {
    const customHeaders = {
      Authorization: 'Bearer test-token',
      'X-Custom-Header': 'custom-value',
    };

    let receivedHeaders: any;
    server.on('connection', (ws, request) => {
      receivedHeaders = request.headers;
      // Send completion message so the test resolves
      ws.send(
        JSON.stringify({
          completedAt: Date.now(),
          inProgressCount: 0,
          status: 'PASSED',
        })
      );
    });

    await waitForBuildToComplete({
      notifyServiceUrl: testUrl,
      buildId: 'test-build',
      headers: customHeaders,
      log,
    });

    expect(receivedHeaders.authorization).toBe('Bearer test-token');
    expect(receivedHeaders['x-custom-header']).toBe('custom-value');
  });

  it('throws NotifyServiceAuthenticationError for 400 status code', async () => {
    const httpServer = createServer();

    httpServer.on('upgrade', (_request, socket, _head) => {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
    });

    await new Promise<void>((resolve) => {
      httpServer.listen(0, () => resolve());
    });

    const port = (httpServer.address() as any).port;
    const errorUrl = `ws://localhost:${port}`;

    try {
      const error = await waitForBuildToComplete({
        notifyServiceUrl: errorUrl,
        buildId: 'test-build',
        log,
      }).catch((error_) => error_);

      expect(error).toBeInstanceOf(NotifyServiceAuthenticationError);
      expect(error.message).toBe('Invalid build ID');
      expect(error.statusCode).toBe(400);
    } finally {
      httpServer.close();
    }
  });

  it('throws NotifyServiceAuthenticationError for 401 status code and hangs up', async () => {
    const httpServer = createServer();
    let serverSocket: Socket | undefined;
    const clientHungUp = new Promise<void>((resolve) => {
      httpServer.on('upgrade', (_request, socket: Socket, _head) => {
        // Keep the connection open, so only the client can end it
        serverSocket = socket;
        socket.on('end', () => resolve());
        socket.write('HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n');
      });
    });

    await new Promise<void>((resolve) => {
      httpServer.listen(0, () => resolve());
    });

    const port = (httpServer.address() as any).port;
    const errorUrl = `ws://localhost:${port}`;

    try {
      const error = await waitForBuildToComplete({
        notifyServiceUrl: errorUrl,
        buildId: 'test-build',
        log,
      }).catch((error_) => error_);

      expect(error).toBeInstanceOf(NotifyServiceAuthenticationError);
      expect(error.message).toBe('Unauthorized request');
      expect(error.statusCode).toBe(401);
      // Well before ws's 4s handshake timeout would abort the request on its own
      const outcome = await Promise.race([
        clientHungUp.then(() => 'hung up'),
        new Promise((resolve) => setTimeout(() => resolve('still open'), 1000)),
      ]);
      expect(outcome).toBe('hung up');
    } finally {
      serverSocket?.destroy();
      httpServer.close();
    }
  });

  it('throws NotifyServiceAuthenticationError for 403 status code', async () => {
    const httpServer = createServer();

    httpServer.on('upgrade', (_request, socket, _head) => {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
    });

    await new Promise<void>((resolve) => {
      httpServer.listen(0, () => resolve());
    });

    const port = (httpServer.address() as any).port;
    const errorUrl = `ws://localhost:${port}`;

    try {
      const error = await waitForBuildToComplete({
        notifyServiceUrl: errorUrl,
        buildId: 'test-build',
        log,
      }).catch((error_) => error_);

      expect(error).toBeInstanceOf(NotifyServiceAuthenticationError);
      expect(error.message).toBe('Access denied to build');
      expect(error.statusCode).toBe(403);
    } finally {
      httpServer.close();
    }
  });

  it('throws NotifyServiceAuthenticationError for 404 status code', async () => {
    const httpServer = createServer();

    httpServer.on('upgrade', (_request, socket, _head) => {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
    });

    await new Promise<void>((resolve) => {
      httpServer.listen(0, () => resolve());
    });

    const port = (httpServer.address() as any).port;
    const errorUrl = `ws://localhost:${port}`;

    try {
      const error = await waitForBuildToComplete({
        notifyServiceUrl: errorUrl,
        buildId: 'test-build',
        log,
      }).catch((error_) => error_);

      expect(error).toBeInstanceOf(NotifyServiceAuthenticationError);
      expect(error.message).toBe('Build not found');
      expect(error.statusCode).toBe(404);
    } finally {
      httpServer.close();
    }
  });

  it('throws NotifyServiceError for other status codes in unexpected-response', async () => {
    const httpServer = createServer();

    httpServer.on('upgrade', (_request, socket, _head) => {
      socket.write('HTTP/1.1 500 Internal Server Error\r\n\r\n');
      socket.destroy();
    });

    await new Promise<void>((resolve) => {
      httpServer.listen(0, () => resolve());
    });

    const port = (httpServer.address() as any).port;
    const errorUrl = `ws://localhost:${port}`;

    try {
      const error = await waitForBuildToComplete({
        notifyServiceUrl: errorUrl,
        buildId: 'test-build',
        log,
      }).catch((error_) => error_);

      expect(error).toBeInstanceOf(NotifyServiceError);
      expect(error.message).toBe('Unexpected response from notify service');
      expect(error.statusCode).toBe(500);
    } finally {
      httpServer.close();
    }
  });
});
