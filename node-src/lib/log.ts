import chalk from 'chalk';
import debug from 'debug';
import { createWriteStream, mkdirSync, rm, rmSync } from 'fs';
import path from 'path';
import stripAnsi from 'strip-ansi';
import { format } from 'util';

import { Flags, Options } from '../types';
import { errorSerializer } from './logSerializers';
import { scrubSecrets } from './utilities';

interface QueueMessage {
  type: LogType;
  messages: string[];
}

const LOG_LEVELS = { silent: 0, error: 1, warn: 2, info: 3, debug: 4 };
const DEFAULT_LEVEL = 'info';

// Top-level promise rejection handler to deal with initialization errors
const handleRejection = (reason: string) => console.error('Unhandled promise rejection:', reason);
process.on('unhandledRejection', handleRejection);

const isPrintable = (value: any) => {
  const type = typeof value;
  return type === 'string' || type === 'number' || type === 'boolean';
};

// Omits any JSON metadata, returning only the message string
const logInteractive = (args: any[]): string[] =>
  args
    .map((argument) => (argument && argument.message) || argument)
    .filter((argument) => isPrintable(argument))
    .map(String);

// Stringifies metadata to JSON
const logVerbose = (type: string, args: any[]) => {
  // An Error logged at any level, such as a warning that passes one, keeps its name and message.
  const stringify = (argument: any) =>
    JSON.stringify(
      type === 'error' || argument instanceof Error ? errorSerializer(argument) : argument
    );
  return args.map((argument) => (isPrintable(argument) ? String(argument) : stringify(argument)));
};

// Generate a timestamp like "14:30:00.123" in local time.
// Reuse one formatter, since toLocaleTimeString builds a new one on every call.
const timeFormat = new Intl.DateTimeFormat('en-US', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  fractionalSecondDigits: 3,
  hour12: false,
});
const getTimeString = () => timeFormat.format(new Date());

const createPrefixer =
  (color = false, prefix?: string) =>
  (messages: string[]) => {
    // Empty lines get no prefix.
    if (messages.every((message) => /^\s*$/.test(message))) return messages;

    const pre = prefix ?? chalk.dim(getTimeString());
    if (pre === '') return color ? messages : messages.map((message) => stripAnsi(message));

    // Pad lines with spaces to align with the prefix
    const padding = ' '.repeat(stripAnsi(pre).length + 1);
    return [
      color ? pre : stripAnsi(pre),
      ...messages.map((message) => {
        if (typeof message !== 'string') return message;
        const string = color ? message : stripAnsi(message);
        return string.replaceAll('\n', `\n${padding}`);
      }),
    ];
  };

type LogType = 'error' | 'warn' | 'info' | 'debug';
export type LogFunction = (...args: any[]) => void;
export interface Logger {
  error: LogFunction;
  warn: LogFunction;
  info: LogFunction;
  log: LogFunction;
  file: LogFunction;
  debug: LogFunction;
  queue: () => void;
  flush: () => void;
  pause: () => void;
  resume: () => void;
  getLevel: () => keyof typeof LOG_LEVELS;
  setLevel: (value: keyof typeof LOG_LEVELS) => void;
  setInteractive: (value: boolean) => void;
  setLogFile: (path: string | undefined) => void;
  setSecrets: (secrets: string[]) => void;
  removeLogFile: () => void;
}

const fileLogger = {
  queue: [] as string[],
  stream: undefined as ReturnType<typeof createWriteStream> | undefined,
  filepath: undefined as string | undefined,
  secrets: [] as string[],
  paused: false,
  append(...messages: string[]) {
    this.queue.push(...messages, '\n');
  },
  disable() {
    this.append = () => {};
    this.queue = [];
    this.stream?.end();
    this.stream = undefined;
  },
  remove() {
    this.disable();
    if (this.filepath) {
      try {
        rmSync(this.filepath, { force: true });
      } catch {
        // Removing the log file is cleanup; one that can't be removed stays behind.
      }
      this.filepath = undefined;
    }
  },
  pause() {
    if (this.stream && !this.paused) {
      this.stream.cork();
      this.paused = true;
    }
  },
  resume() {
    if (this.stream && this.paused) {
      this.stream.uncork();
      this.paused = false;
    }
  },
  initialize(filepath: string, onError: LogFunction) {
    // A log file the CLI can't write is reported, and the run goes on without one.
    const fail = (err: unknown) => {
      this.disable();
      onError(err);
    };
    rm(filepath, { force: true }, (err) => {
      if (err) {
        fail(err);
      } else {
        try {
          mkdirSync(path.dirname(filepath), { recursive: true });
        } catch (mkdirError) {
          fail(mkdirError);
          return;
        }

        this.stream = createWriteStream(filepath, { flags: 'a' });
        this.stream.on('error', fail);
        this.filepath = filepath;
        this.append = (...messages: string[]) => {
          const line = messages
            .reduce((result, message) => result + message + (message === '\n' ? '' : ' '), '')
            .trim();
          this.stream?.write(scrubSecrets(line, this.secrets) + '\n');
        };
        if (this.queue.length > 0) this.append(...this.queue);
        this.queue = [];
      }
    });
  },
};

/**
 * The secrets set with `setSecrets`, which error monitoring also scrubs from Sentry events.
 *
 * @returns The secrets to redact.
 */
export const getRedactedSecrets = () => fileLogger.secrets;

// With DEBUG=https-proxy-agent, the dependency logs its proxy URL, credentials included. However
// debug escapes, normalizes, or truncates the URL, the line starts the same way, so drop everything
// after it. The CLI's own "Using proxy agent" line logs the proxy with its credentials masked.
const withoutProxyURL = (message: string) =>
  message.replace(/(Creating new HttpsProxyAgent instance:).*/, '$1 <redacted>');

// The level the terminal shows: the option, then the flag, then LOG_LEVEL, then info.
// DISABLE_LOGGING=true silences it.
const resolveTerminalLogLevel = (flags?: Flags, options?: Partial<Options>) => {
  const { DISABLE_LOGGING, LOG_LEVEL = '' } = process.env;
  if (DISABLE_LOGGING === 'true') return 'silent';
  return (
    options?.logLevel ||
    flags?.logLevel ||
    (LOG_LEVEL.toLowerCase() as Flags['logLevel']) ||
    DEFAULT_LEVEL
  );
};

// Interactive output needs the option or the flag, and debug output turns it off.
const resolveInteractiveLogging = (flags?: Flags, options?: Partial<Options>) =>
  (options?.interactive || flags?.interactive) && !(options?.debug || flags?.debug);

export const createLogger = (flags?: Flags, options?: Partial<Options>) => {
  let level = resolveTerminalLogLevel(flags, options);

  // The log file always captures debug-level logs, independent of the UI level (except when
  // logging is fully disabled).
  const fileLevel: keyof typeof LOG_LEVELS =
    process.env.DISABLE_LOGGING === 'true' ? 'silent' : 'debug';

  let interactive = resolveInteractiveLogging(flags, options);
  let enqueue = false;
  const queue: QueueMessage[] = [];

  const prefix = options?.logPrefix ?? flags?.logPrefix ?? process.env.LOG_PREFIX;
  const logPrefixer = createPrefixer(true, prefix);
  const filePrefixer = createPrefixer(false, prefix);

  const log =
    (type: LogType, logFileOnly?: boolean) =>
    (...args: any[]) => {
      const logs = logVerbose(type, args);

      if (LOG_LEVELS[fileLevel] >= LOG_LEVELS[type]) {
        fileLogger.append(...filePrefixer(logs));
      }

      if (logFileOnly) return;

      if (LOG_LEVELS[level] < LOG_LEVELS[type]) return;

      const messages = interactive ? logInteractive(args) : logPrefixer(logs);
      if (messages.length === 0) return;

      if (enqueue) queue.push({ type, messages });
      else console[type](...messages);
    };

  const logger: Logger = {
    getLevel() {
      return level;
    },
    setLevel(value: keyof typeof LOG_LEVELS) {
      if (value in LOG_LEVELS) level = value;
      else throw new Error(`Invalid level, expecting one of ${Object.keys(LOG_LEVELS).join(', ')}`);
    },
    setInteractive(value: boolean) {
      interactive = !!value;
    },
    setLogFile(path: string | undefined) {
      if (path) fileLogger.initialize(path, log('error'));
      else fileLogger.disable();
    },
    // Replace these values with <redacted> in everything written to the log file or sent to Sentry.
    // A logged error object is JSON, so a secret with a quote, backslash or newline appears escaped.
    setSecrets(secrets: string[]) {
      // Longest first, so a secret that starts with a shorter one is redacted whole.
      fileLogger.secrets = [
        ...new Set(secrets.flatMap((secret) => [secret, JSON.stringify(secret).slice(1, -1)])),
      ].sort((a, b) => b.length - a.length);
    },
    removeLogFile() {
      fileLogger.remove();
    },
    pause: () => {
      fileLogger.pause();
    },
    resume: () => {
      fileLogger.resume();
    },
    error: log('error'),
    warn: log('warn'),
    info: log('info'),
    log: log('info'),
    file: log('info', true),
    debug: log('debug'),
    queue: () => {
      enqueue = true;
    },
    flush: () => {
      while (queue.length > 0) {
        const { type, messages } = queue.shift() as QueueMessage;
        console.log('');
        console[type](...messages);
      }
      enqueue = false;
    },
  };

  debug.log = (...args: any[]) => logger.debug(withoutProxyURL(format(...args)));

  process.off('unhandledRejection', handleRejection);
  process.on('unhandledRejection', (reason) =>
    logger.error('Unhandled promise rejection:', reason)
  );

  return logger;
};
