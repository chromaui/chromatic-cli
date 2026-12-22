import { HttpsProxyAgent, HttpsProxyAgentOptions } from 'https-proxy-agent';
import noProxy from 'no-proxy';
import { URL } from 'url';

import { Context } from '../types';

const agents = {};

// An authenticated proxy carries its credentials in the URL (http://user:password@host), so drop
// everything up to the last @ before logging it, newlines included. A password may contain @, and
// masking too much (such as an @ in a path) is better than logging part of a password.
const withoutCredentials = (proxy: string) =>
  proxy.replace(/^([a-z][\d+.a-z-]*:\/\/)?.*@/is, '$1<redacted>@');

const getProxyAgent = (
  { env, log }: Pick<Context, 'env' | 'log'>,
  url: string,
  // Plain TCP options, since a proxy URL is usually http:; <any> resolves to never.
  options?: HttpsProxyAgentOptions<'http:'>
) => {
  const proxy = env.HTTPS_PROXY || env.HTTP_PROXY;
  if (!proxy || noProxy(url)) return undefined;

  log.debug({ url, proxy: withoutCredentials(proxy), options }, 'Using proxy agent');
  // An agent with options of its own, such as a request's abort signal, which ends a CONNECT the
  // proxy never answers, serves only that request.
  if (options) return new HttpsProxyAgent(proxy, options);
  const requestHost = new URL(url).host;
  if (!agents[requestHost]) {
    agents[requestHost] = new HttpsProxyAgent(proxy);
  }
  return agents[requestHost];
};

export default getProxyAgent;
