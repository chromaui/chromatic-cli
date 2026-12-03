import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Starts a fake Chromatic index that answers createAppToken, `{ app { id } }` and
 * `{ app { lastBuild { app { id } } } }` the way the real one does. Point CHROMATIC_INDEX_URL at its
 * URL.
 *
 * @param projects The project ID, as 24 hex characters, for each project token it knows.
 * @param project How every project looks to a project token.
 * @param project.readsId Whether a project token may read `app { id }`. The index refuses it until
 * CAP-5987 ships, with the error below.
 * @param project.hasBuilds Whether the project has a last build. Off by default, so a test of
 * `app { id }` can't pass through the fallback.
 *
 * @returns Its URL, and close to stop it.
 */
export async function startFakeIndex(
  projects: Record<string, string>,
  { readsId = true, hasBuilds = false } = {}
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
      const id = request.headers.authorization?.replace('Bearer session-', '');
      if (query.includes('lastBuild')) {
        return send({ data: { app: { lastBuild: hasBuilds ? { app: { id } } : undefined } } });
      }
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
