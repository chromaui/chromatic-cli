import chalk from 'chalk';
import { FetchError, Response } from 'node-fetch';
import { dedent } from 'ts-dedent';

import { lcfirst } from '../../../lib/utilities';
import { error as icon } from '../../components/icons';
import link from '../../components/link';

// A 4xx means an HTTP response arrived, from Chromatic or a proxy in front of it, so don't blame the network.
const describeCause = (statusCode?: number) => {
  if (!statusCode || statusCode < 400 || statusCode >= 500) {
    return dedent`
      Could not connect to the Chromatic API. Check your internet connection or try again later.
      Service status updates are provided at ${link('https://status.chromatic.com')}
    `;
  }
  const proxyHint =
    statusCode === 403
      ? "\nIf you're behind a proxy or firewall, check that it allows requests to Chromatic."
      : '';
  return `The request to the Chromatic API failed with the HTTP status below.${proxyHint}`;
};

export default function fetchError(
  { title }: { title: string },
  {
    error,
    response,
    statusCode,
  }: { error?: FetchError; response?: Response; statusCode?: Response['status'] } = {}
) {
  const err = error ? chalk`\n{dim → ${error.message || error.toString()}}` : '';
  const statusText = response && response.statusText ? ` ${response.statusText}` : '';
  const status = statusCode ? chalk`\n{dim → Status: ${statusCode}${statusText}}` : '';
  return dedent(chalk`
    ${icon} {bold Failed to ${lcfirst(title)}}

    ${describeCause(statusCode)}
    ${err}${status}
  `);
}
