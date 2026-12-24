/**
 * Starts each pin file as a fresh worker would. The `pins` project in `vitest.config.mts` runs the
 * failure and option pins without per-file isolation, so a worker loads the CLI's dependencies once
 * instead of once per file. Before each file, this drops the modules the file before loaded, which
 * its mocks shaped, and retires the Sentry recorder it kept on the global object (see `sentry.ts`),
 * so the file's events and `sentryStarted()` start empty.
 */
import { vi } from 'vitest';

vi.resetModules();
const recorder = Symbol.for('chromatic.failurePin.sentry');
(globalThis as any)[recorder]?.retire?.();
Reflect.deleteProperty(globalThis, recorder);
