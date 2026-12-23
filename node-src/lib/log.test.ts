import debug from 'debug';
import { createWriteStream, mkdirSync, rmSync } from 'fs';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, MockInstance, vi } from 'vitest';

import { createLogger } from './log';

vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>();
  return {
    ...actual,
    createWriteStream: vi.fn(),
    mkdirSync: vi.fn(),
    rm: vi.fn((_path: string, _options: unknown, callback: (err: null) => void) => callback(null)),
    rmSync: vi.fn(),
  };
});

let consoleError: MockInstance<typeof console.error>;
let consoleWarn: MockInstance<typeof console.warn>;
let consoleInfo: MockInstance<typeof console.info>;
let consoleDebug: MockInstance<typeof console.debug>;

beforeEach(() => {
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  consoleInfo = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  consoleDebug = vi.spyOn(console, 'debug').mockImplementation(() => undefined);

  vi.useFakeTimers();
  vi.setSystemTime(new Date().setTime(0));
});

afterEach(() => {
  delete process.env.DISABLE_LOGGING;
  delete process.env.LOG_LEVEL;
  delete process.env.LOG_PREFIX;

  consoleError.mockReset();
  consoleWarn.mockReset();
  consoleInfo.mockReset();
  consoleDebug.mockReset();

  vi.useRealTimers();
});

const timestamp = expect.stringMatching(/\d\d:\d\d:\d\d.\d\d\d/);

describe('log prefix', () => {
  it('should use the log prefix from environment variables', () => {
    process.env.LOG_PREFIX = 'env-prefix';
    const logger = createLogger();
    logger.info('message');
    expect(consoleInfo).toHaveBeenCalledWith('env-prefix', 'message');
  });

  it('should use the log prefix from flags', () => {
    process.env.LOG_PREFIX = 'env-prefix';
    const logger = createLogger({ logPrefix: 'flag-prefix' });
    logger.info('message');
    expect(consoleInfo).toHaveBeenCalledWith('flag-prefix', 'message');
  });

  it('should prefer the log prefix from options', () => {
    process.env.LOG_PREFIX = 'env-prefix';
    const logger = createLogger({ logPrefix: 'flag-prefix' }, { logPrefix: 'option-prefix' });
    logger.info('message');
    expect(consoleInfo).toHaveBeenCalledWith('option-prefix', 'message');
  });

  it('should use a timestamp as prefix by default', () => {
    const logger = createLogger();
    logger.info('message');
    expect(consoleInfo).toHaveBeenCalledWith(timestamp, 'message');
  });

  it('should not use a prefix if set to an empty string', () => {
    process.env.LOG_PREFIX = '';
    const logger = createLogger();
    logger.info('message');
    expect(consoleInfo).toHaveBeenCalledWith('message');
  });

  it('should not use a prefix in interactive mode', () => {
    process.env.LOG_PREFIX = 'env-prefix';
    const logger = createLogger({ interactive: true, logPrefix: 'flag-prefix' });
    logger.info('message');
    expect(consoleInfo).toHaveBeenCalledWith('message');
  });
});

describe('log levels', () => {
  it('should ignore debug messages by default', () => {
    const logger = createLogger();

    logger.error('error', 1, 2);
    expect(consoleError).toHaveBeenCalledWith(timestamp, 'error', '1', '2');

    logger.warn('warning', 1, 2);
    expect(consoleWarn).toHaveBeenCalledWith(timestamp, 'warning', '1', '2');

    logger.info('message', 1, 2);
    expect(consoleInfo).toHaveBeenCalledWith(timestamp, 'message', '1', '2');

    logger.debug('data', 1, 2);
    expect(consoleDebug).not.toHaveBeenCalled();
  });

  it('should use the log level from environment variables', () => {
    process.env.LOG_LEVEL = 'debug';
    const logger = createLogger();

    logger.error('error');
    expect(consoleError).toHaveBeenCalledWith(timestamp, 'error');

    logger.warn('warning');
    expect(consoleWarn).toHaveBeenCalledWith(timestamp, 'warning');

    logger.info('message');
    expect(consoleInfo).toHaveBeenCalledWith(timestamp, 'message');

    logger.debug('data');
    expect(consoleDebug).toHaveBeenCalledWith(timestamp, 'data');
  });

  it('should use the log level from flags', () => {
    process.env.LOG_LEVEL = 'debug';
    const logger = createLogger({ logLevel: 'warn' });

    logger.error('error');
    expect(consoleError).toHaveBeenCalledWith(timestamp, 'error');

    logger.warn('warning');
    expect(consoleWarn).toHaveBeenCalledWith(timestamp, 'warning');

    logger.info('message');
    expect(consoleInfo).not.toHaveBeenCalled();

    logger.debug('data');
    expect(consoleDebug).not.toHaveBeenCalled();
  });

  it('should prefer the log level from options', () => {
    process.env.LOG_LEVEL = 'debug';
    const logger = createLogger({ logLevel: 'warn' }, { logLevel: 'error' });

    logger.error('error');
    expect(consoleError).toHaveBeenCalledWith(timestamp, 'error');

    logger.warn('warning');
    expect(consoleWarn).not.toHaveBeenCalled();

    logger.info('message');
    expect(consoleInfo).not.toHaveBeenCalled();

    logger.debug('data');
    expect(consoleDebug).not.toHaveBeenCalled();
  });

  it('should respect DISABLE_LOGGING regardless of logLevel flag or option', () => {
    process.env.DISABLE_LOGGING = 'true';
    process.env.LOG_LEVEL = 'debug';
    const logger = createLogger({ logLevel: 'warn' }, { logLevel: 'error' });
    logger.error('error');
    expect(consoleError).not.toHaveBeenCalled();
  });
});

it('stringifies non-primitive values', () => {
  const logger = createLogger();
  logger.info('message', 1, true, null, undefined, { key: 'value' });
  expect(consoleInfo).toHaveBeenCalledWith(
    timestamp,
    'message',
    '1',
    'true',
    'null',
    undefined,
    JSON.stringify({ key: 'value' })
  );
});

describe('log file', () => {
  it('writes debug-level logs to the file even when the console level is info', () => {
    const writes = captureFileWrites();
    const logger = createLogger({ logLevel: 'info' });
    logger.setLogFile('chromatic.log');

    logger.debug('turbosnap detail');

    expect(consoleDebug).not.toHaveBeenCalled();
    expect(writes.join('')).toContain('turbosnap detail');
  });

  it('writes info logs to the file even when the console level is higher', () => {
    const writes = captureFileWrites();
    const logger = createLogger({ logLevel: 'warn' });
    logger.setLogFile('chromatic.log');

    logger.info('still logged to file');

    expect(consoleInfo).not.toHaveBeenCalled();
    expect(writes.join('')).toContain('still logged to file');
  });

  it('redacts secrets from the file', () => {
    const writes = captureFileWrites();
    const logger = createLogger({ logLevel: 'info' });
    logger.setSecrets(['secret-token']);
    logger.setLogFile('chromatic.log');

    logger.error("No app with code 'secret-token' found");

    expect(writes.join('')).toContain("No app with code '<redacted>' found");
    expect(writes.join('')).not.toContain('secret-token');
  });

  it.each(['warn', 'debug'] as const)('keeps the message of an error logged with %s', (level) => {
    const writes = captureFileWrites();
    const logger = createLogger({ logLevel: 'info' });
    logger.setLogFile('chromatic.log');

    logger[level]('Failed', Object.assign(new Error('index file smaller'), { exitCode: 128 }));

    expect(writes.join('')).toContain(
      '{"sanitizedErr":{"name":"Error","message":"index file smaller","exitCode":128}}'
    );
  });

  it('redacts a secret whole when a shorter secret starts it', () => {
    const writes = captureFileWrites();
    const logger = createLogger({ logLevel: 'info' });
    logger.setSecrets(['foo"bar', String.raw`foo\"bar-credential`]);
    logger.setLogFile('chromatic.log');

    logger.error(String.raw`token foo\"bar-credential`);

    expect(writes.join('')).toContain('token <redacted>');
    expect(writes.join('')).not.toContain('credential');
  });

  it('redacts a secret that JSON escapes inside a logged error', () => {
    const writes = captureFileWrites();
    const logger = createLogger({ logLevel: 'info' });
    logger.setSecrets(['quote"secret\n']);
    logger.setLogFile('chromatic.log');

    logger.error('Failed', new Error('bad token quote"secret\n'));

    expect(writes.join('')).toContain('"message":"bad token <redacted>"');
  });

  // However debug prints the URL (escaped, percent-encoded, or as given), the password never shows.
  it.each([
    'http://user:fake-pw@127.0.0.1:8080',
    'http://user:fake@pw@127.0.0.1:8080',
    'user:fake\'pw"x@127.0.0.1:8080/`',
    'user:fake\npw@127.0.0.1:8080',
    String.raw`user:fake\pw@127.0.0.1:8080`,
  ])("keeps the proxy password in %j out of https-proxy-agent's DEBUG output", (proxy) => {
    process.env.LOG_LEVEL = 'debug';
    const writes = captureFileWrites();
    const logger = createLogger();
    logger.setLogFile('chromatic.log');
    debug.enable('https-proxy-agent');
    try {
      new HttpsProxyAgent(proxy);
    } finally {
      debug.disable();
    }

    for (const output of [JSON.stringify(consoleDebug.mock.calls), writes.join('')]) {
      expect(output).toContain('Creating new HttpsProxyAgent instance: <redacted>');
      expect(output).not.toMatch(/fake/);
    }
  });

  it("keeps dependencies' other DEBUG output as it is", () => {
    process.env.LOG_LEVEL = 'debug';
    const writes = captureFileWrites();
    const logger = createLogger();
    logger.setLogFile('chromatic.log');

    debug.log('Creating `net.Socket`: %o', { host: 'proxy.example', port: 8080 });

    for (const output of [JSON.stringify(consoleDebug.mock.calls), writes.join('')]) {
      expect(output).toContain("Creating `net.Socket`: { host: 'proxy.example', port: 8080 }");
    }
  });

  it('does not write to the file when DISABLE_LOGGING is set', () => {
    process.env.DISABLE_LOGGING = 'true';
    const writes = captureFileWrites();
    const logger = createLogger();
    logger.setLogFile('chromatic.log');

    logger.error('boom');
    logger.debug('detail');

    expect(writes.join('')).toBe('');
  });

  it('removeLogFile ends the stream and deletes the file', () => {
    const end = vi.fn();
    vi.mocked(createWriteStream).mockReturnValue({
      write: () => true,
      cork: () => undefined,
      uncork: () => undefined,
      end,
      on: () => undefined,
    } as any);

    const logger = createLogger();
    logger.setLogFile('chromatic.log');

    logger.removeLogFile();

    expect(end).toHaveBeenCalled();
    expect(rmSync).toHaveBeenCalledWith('chromatic.log', { force: true });
  });

  describe('that the CLI cannot write', () => {
    let actual: typeof import('fs');
    let directory: string;
    let notAFolder: string;

    beforeEach(async () => {
      actual = await vi.importActual<typeof import('fs')>('fs');
      directory = actual.mkdtempSync(path.join(tmpdir(), 'chromatic-log-'));
      // A log path under a regular file can't be opened or created, even by root.
      notAFolder = path.join(directory, 'file');
      actual.writeFileSync(notAFolder, '');
    });

    afterEach(() => {
      actual.rmSync(directory, { recursive: true, force: true });
    });

    it('reports a file it cannot open and keeps logging to the console only', async () => {
      const stream = actual.createWriteStream(path.join(notAFolder, 'chromatic.log'));
      const write = vi.spyOn(stream, 'write');
      vi.mocked(createWriteStream).mockReturnValue(stream);
      const logger = createLogger();
      logger.setLogFile(path.join(notAFolder, 'chromatic.log'));

      await vi.waitFor(() => expect(errorOutput()).toContain('ENOTDIR'));
      write.mockClear();
      logger.info('still running');

      expect(consoleInfo.mock.calls.flat().join(' ')).toContain('still running');
      expect(write).not.toHaveBeenCalled();
    });

    it('reports a folder it cannot create', () => {
      vi.mocked(mkdirSync).mockImplementationOnce(actual.mkdirSync);
      const logger = createLogger();
      logger.setLogFile(path.join(notAFolder, 'logs', 'chromatic.log'));

      expect(errorOutput()).toContain(path.join(notAFolder, 'logs'));
      expect(createWriteStream).not.toHaveBeenCalled();
    });
  });
});

function errorOutput() {
  return consoleError.mock.calls.flat().join(' ');
}

function captureFileWrites() {
  const writes: string[] = [];
  vi.mocked(createWriteStream).mockReturnValue({
    write: (chunk: string) => {
      writes.push(chunk);
      return true;
    },
    cork: () => undefined,
    uncork: () => undefined,
    end: () => undefined,
    on: () => undefined,
  } as any);
  return writes;
}
