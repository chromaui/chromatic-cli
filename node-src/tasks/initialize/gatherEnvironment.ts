import { Deps } from '../../types';

type GatherEnvironmentDeps = Pick<Deps, 'env' | 'log'>;

export const gatherEnvironment = (deps: GatherEnvironmentDeps): Record<string, string> => {
  const environment = {};

  // Send only the CI variables ENVIRONMENT_WHITELIST matches: the rest can hold secrets from the
  // user's build environment.
  for (const [key, value] of Object.entries(process.env)) {
    if (!value) continue;

    if (deps.env.ENVIRONMENT_WHITELIST.some((regex) => key.match(regex))) {
      environment[key] = value;
    }
  }

  deps.log.debug(`Got environment:\n${JSON.stringify(environment, undefined, 2)}`);

  return environment;
};
