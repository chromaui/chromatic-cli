import { dedent } from 'ts-dedent';

import link from '../../components/link';

/**
 * Explain that the Chromatic API returned no data for the project, which happens during an outage.
 * The task's failure message puts it under "Failed to <task>".
 *
 * @returns A message saying Chromatic may be having trouble.
 */
export default function indexUnavailable() {
  return dedent`
    The Chromatic API returned no data for your project. Chromatic may be having trouble, so try again in a few minutes.
    Service status updates are provided at ${link('https://status.chromatic.com')}
  `;
}
