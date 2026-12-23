/**
 * A Sentry transport that keeps the events the CLI's real `beforeSend` lets through, in place of
 * the network. A pin file mocks `@sentry/node` with `recordingSentry` and imports
 * `errorMonitoring.ts` as the CLI's mains do, so every capture runs the real filters.
 */
import type * as SentryModule from '@sentry/node';

type Sentry = typeof SentryModule;

// Kept on the global object: a pin that reloads modules, such as the Action's, gets a fresh copy of
// this file, while the mocked `@sentry/node` keeps sending to the first one.
const store: { sentry?: Sentry; started?: boolean; kept: SentryModule.Event[] } = ((
  globalThis as any
)[Symbol.for('chromatic.failurePin.sentry')] ??= { kept: [] });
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
      return actual.init({
        ...options,
        enabled: true,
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
