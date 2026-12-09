import path from 'node:path';

import dotenv from 'dotenv';

type Environment = Record<string, string | undefined>;

/**
 * The environment a build from directory sees: the variables already set plus its .env, loaded the
 * way the CLI loads it for a build, so DOTENV_CONFIG_PATH, encoding and override still apply. init
 * and doctor call this because the CLI doesn't load the token for them: they check a project that
 * may not be the folder they run in.
 *
 * @param directory The project's directory.
 *
 * @returns The variables a build from there sees.
 */
export function projectEnvironment(directory: string): Environment {
  const { DOTENV_PATH, DOTENV_CONFIG_PATH } = process.env;
  // dotenv reads an empty path as its default, .env.
  const configured = (DOTENV_PATH ?? DOTENV_CONFIG_PATH) || '.env';
  // dotenv expands a path starting with ~ itself.
  const file = configured.startsWith('~') ? configured : path.resolve(directory, configured);
  const environment: Environment = { ...process.env };
  dotenv.config({ path: file, processEnv: environment, quiet: true });
  return environment;
}

/** Where the project token came from. */
export type TokenSource = 'flag' | 'config' | 'environment';

/**
 * The project token a build uses: --project-token, then the config file's projectToken, then
 * CHROMATIC_PROJECT_TOKEN. The first one set wins even when it's empty, so an empty CI secret
 * stops the build instead of falling through to another project's token.
 *
 * @param input What the build was given.
 * @param input.flag --project-token.
 * @param input.configToken projectToken from the config file.
 * @param input.env The build's environment, such as projectEnvironment(directory).
 * @param input.env.CHROMATIC_PROJECT_TOKEN The token in the environment.
 *
 * @returns The token and where it came from, or nothing when the winning value is empty.
 */
export function resolveProjectToken(input: {
  flag?: string;
  configToken?: string;
  env: { CHROMATIC_PROJECT_TOKEN?: string };
}): { token: string; source: TokenSource } | undefined {
  const sources: [TokenSource, string | undefined][] = [
    ['flag', input.flag],
    ['config', input.configToken],
    ['environment', input.env.CHROMATIC_PROJECT_TOKEN],
  ];
  const [source, token] = sources.find(([, value]) => value !== undefined) ?? [];
  return source && token ? { token, source } : undefined;
}
