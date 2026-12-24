/**
 * A Sentry transport that keeps the events the CLI's real `beforeSend` lets through, in place of
 * the network. A pin file mocks `@sentry/node` with `recordingSentry` and imports
 * `errorMonitoring.ts` as the CLI's mains do, so every capture runs the real filters.
 */
import type * as SentryModule from '@sentry/node';
import type { EventEmitter } from 'events';

type Sentry = typeof SentryModule;

// Kept on the global object: a pin that reloads modules, such as the Action's, gets a fresh copy of
// this file, while the mocked `@sentry/node` keeps sending to the first one. `sharedWorker.ts`
// retires it before each pin file.
const store: {
  sentry?: Sentry;
  started?: boolean;
  kept: SentryModule.Event[];
  /** Closes the client the last `init` started and removes the process listeners it added. */
  retire?: () => void;
} = ((globalThis as any)[Symbol.for('chromatic.failurePin.sentry')] ??= { kept: [] });

// The process events Sentry's session tracking and integrations listen to.
const PROCESS_EVENTS = ['beforeExit', 'uncaughtException', 'unhandledRejection'];
const processEvents: EventEmitter = process;
const listeners = (event: string) =>
  processEvents.listeners(event) as ((...args: unknown[]) => void)[];
const { kept } = store;

/**
 * Sentry with `init` turned on and pointed at a recording transport, whatever the environment
 * says, so a run sends what a customer's release build would.
 *
 * @param importOriginal Loads the real `@sentry/node`.
 *
 * @returns The module to mock `@sentry/node` with.
 */
export async function recordingSentry(importOriginal: <T>() => Promise<T>): Promise<Sentry> {
  const actual = await importOriginal<Sentry>();
  store.sentry = actual;
  return {
    ...actual,
    init: (options) => {
      store.started = true;
      // The Action's pin starts Sentry once per row, and a fresh process would have none before.
      store.retire?.();
      const before = PROCESS_EVENTS.map((event) => new Set(listeners(event)));
      const client = actual.init({
        ...options,
        enabled: true,
        // Leave out child-process breadcrumbs, which no pin reads: each init subscribes them to a
        // process-wide channel, and closing the client doesn't unsubscribe them.
        defaultIntegrations: actual
          .getDefaultIntegrations(options ?? {})
          .filter(({ name }) => name !== 'ProcessAndThreadBreadcrumbs'),
        transport: () => ({
          send: async ([, items]) => {
            for (const [header, payload] of items) {
              if (header.type === 'event') kept.push(payload as SentryModule.Event);
            }
            return {};
          },
          flush: async () => true,
        }),
      });
      const added = PROCESS_EVENTS.flatMap((event, index) =>
        listeners(event)
          .filter((listener) => !before[index].has(listener))
          .map((listener) => [event, listener] as const)
      );
      store.retire = () => {
        void client?.close();
        for (const [event, listener] of added) processEvents.removeListener(event, listener);
      };
      return client;
    },
  };
}

/**
 * Whether anything loaded `errorMonitoring.ts`, which starts Sentry, since this file loaded.
 *
 * @returns True once Sentry started.
 */
export function sentryStarted() {
  return store.started === true;
}

/**
 * The events that reached the transport since the last call, as Sentry titles them: the error's
 * type, plus the fingerprint when a capture set one.
 *
 * @returns One line per event, in the order they were sent.
 */
export async function sentEvents() {
  await store.sentry?.flush();
  return kept.splice(0).map((event) => {
    // Sentry lists an error's causes first and titles the issue by the last value, the error itself.
    const title = event.exception?.values?.at(-1)?.type ?? event.message ?? 'unknown';
    return event.fingerprint ? `${title} [${event.fingerprint.join(', ')}]` : title;
  });
}
