import { InitialContext } from '.';
import GraphQLClient from './io/graphqlClient';
import HTTPClient from './io/httpClient';
import { getConfiguration } from './lib/getConfiguration';

/**
 * Add the HTTP and GraphQL clients and the config file's configuration to `ctx`, and return it. The
 * caller sets `options` and `runtime` before the context is a full `Context`.
 */
export async function setupContext(
  ctx: InitialContext,
  configFile?: string
): Promise<InitialContext> {
  ctx.http = new HTTPClient(ctx);
  ctx.client = new GraphQLClient(ctx, `${ctx.env.CHROMATIC_INDEX_URL}/graphql`, {
    headers: {
      'x-chromatic-session-id': ctx.sessionId,
      'x-chromatic-cli-version': ctx.pkg.version,
      'apollographql-client-name': 'chromatic-cli',
      'apollographql-client-version': ctx.pkg.version,
    },
    retries: 3,
  });
  ctx.configuration = await getConfiguration(configFile);
  return ctx;
}
