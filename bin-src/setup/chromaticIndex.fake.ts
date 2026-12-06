import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Starts a fake Chromatic index that answers createAppToken, `{ app { id } }` and the project's isReactNativeApp the way the real
 * one does. Point CHROMATIC_INDEX_URL at its URL.
 *
 * @param projects The project ID, as 24 hex characters, for each project token it knows.
 * @param project How every project looks to a project token.
 * @param project.readsId Whether a project token may read `app { id }`. An index from before
 * CAP-5987 refuses it, with the error below.
 * @param project.isReactNativeApp Whether it builds every project as a React Native app.
 * @param project.features How it fails the isReactNativeApp query instead: an `error`, as an
 * index refuses a query, or a reply that is `not-json`.
 *
 * @returns Its URL, and close to stop it.
 */
export async function startFakeIndex(
  projects: Record<string, string>,
  {
    readsId = true,
    isReactNativeApp,
    features,
  }: { readsId?: boolean; isReactNativeApp?: boolean; features?: 'error' | 'not-json' } = {}
) {
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const { query, variables } = JSON.parse(body);
      const send = (json: object) => {
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify(json));
      };
      if (query.includes('createAppToken')) {
        const id = projects[variables.projectToken];
        return send(
          id
            ? { data: { appToken: `session-${id}` } }
            : {
                errors: [{ message: `No app with code '${variables.projectToken}' found` }],
              }
        );
      }
      if (query === '{ app { features { isReactNativeApp } } }') {
        if (features === 'not-json') return response.end('<html>Bad gateway</html>');
        if (features === 'error') return send({ errors: [{ message: 'Cannot query field' }] });
        return send({
          // eslint-disable-next-line unicorn/no-null -- the real index answers null for a web project
          data: { app: { features: { isReactNativeApp: isReactNativeApp ?? null } } },
        });
      }
      if (query !== '{ app { id } }') {
        return send({ errors: [{ message: `The fake index doesn't answer ${query}` }] });
      }
      const id = request.headers.authorization?.replace('Bearer session-', '');
      return send(
        readsId
          ? { data: { app: { id } } }
          : {
              errors: [
                { message: 'Cannot access those app fields when authenticating with app code' },
              ],
            }
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}
